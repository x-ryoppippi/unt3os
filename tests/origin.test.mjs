import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { deliverAssets, imageOrigin } from "../scripts/delivery.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "unt3os-delivery-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const ubuntuDirectory = join(root, ".cache/ubuntu");
  const imageDirectory = join(root, ".cache/images");
  const distDirectory = join(root, "dist");
  await Promise.all([
    mkdir(ubuntuDirectory, { recursive: true }),
    mkdir(imageDirectory, { recursive: true }),
    mkdir(join(distDirectory, "assets"), { recursive: true }),
    mkdir(join(root, "public"), { recursive: true }),
  ]);

  const chunks = [Buffer.from("first ubuntu 123"), Buffer.from("second ubuntu123")];
  const staleAlpine = { name: "alpine-562fe590.erofs", bytes: Buffer.from("stale alpine bytes") };
  const chunkManifest = chunks.map(bytes => ({ sha256: hash(bytes), size: bytes.byteLength }));
  const image = Buffer.concat(chunks);
  const manifest = {
    sha256: hash(image),
    size: image.byteLength,
    chunkSize: Math.max(...chunks.map(bytes => bytes.byteLength)),
    chunks: chunkManifest,
  };
  for (const [index, bytes] of chunks.entries()) {
    await writeFile(join(imageDirectory, chunkManifest[index].sha256 + ".bin"), bytes);
  }
  await writeFile(join(ubuntuDirectory, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(imageDirectory, staleAlpine.name), staleAlpine.bytes);
  await writeFile(join(distDirectory, "assets/app-abc.js"), "");
  const template = [
    "/*",
    "  Content-Security-Policy: default-src 'self'; base-uri 'self'; connect-src 'self' blob:; worker-src 'self' blob:",
    "  Cross-Origin-Embedder-Policy: require-corp",
    "",
  ].join("\n");
  await writeFile(join(root, "public/_headers"), template);
  await writeFile(join(distDirectory, "_headers"), template);

  return { root, manifest, staleAlpine, images: { ubuntuSha256: manifest.sha256 } };
}

test("normalises bare HTTPS origins and rejects credentials, paths, queries, and fragments", () => {
  assert.equal(imageOrigin("https://ASSETS.example.test:443/"), "https://assets.example.test");
  assert.equal(imageOrigin("https://assets.example.test:8443"), "https://assets.example.test:8443");
  assert.equal(imageOrigin(""), "");
  for (const value of [
    "http://assets.example.test",
    "https://user@assets.example.test",
    "https://assets.example.test/path",
    "https://assets.example.test?x=1",
    "https://assets.example.test#fragment",
    "https://assets.example.test?",
    "https://assets.example.test#",
    " https://assets.example.test",
    "https://assets.example.test/../path",
    "https://assets.example.test:99999",
    "//assets.example.test",
    "https://*.example.test",
    "https://img.example.test;foo",
    "https://a%2eb.example.test",
    "https://test\n.example",
  ]) {
    assert.throws(() => imageOrigin(value), /UNT3OS_IMAGE_ORIGIN must be a bare HTTPS origin/);
  }
});

test("copies verified runtime assets into dist without distributing the manifest", async t => {
  const { root, manifest, staleAlpine, images } = await fixture(t);

  const result = await deliverAssets({ root, origin: "", ...images });
  const runtime = join(root, "dist/runtime");
  const files = await readdir(runtime);

  assert.equal(result.mode, "local");
  assert.equal(result.imageSha256, manifest.sha256);
  assert.deepEqual(files.toSorted(), manifest.chunks.map(chunk => chunk.sha256 + ".bin").toSorted());
  assert.ok(!files.includes(staleAlpine.name));
  assert.ok(files.every(file => file !== "manifest.json" && file !== "ubuntu.json"));
  for (const chunk of manifest.chunks) {
    const bytes = await readFile(join(runtime, chunk.sha256 + ".bin"));
    assert.equal(bytes.byteLength, chunk.size);
    assert.equal(hash(bytes), chunk.sha256);
  }
});

test("keeps a previous multi-image release intact when staging Ubuntu alone", async t => {
  const { root, manifest, staleAlpine, images } = await fixture(t);
  const old = join(root, ".cache/r2", manifest.sha256, "runtime");
  await mkdir(old, { recursive: true });
  await writeFile(join(old, staleAlpine.name), staleAlpine.bytes);

  const result = await deliverAssets({ root, origin: "https://images.example.test", ...images });
  assert.deepEqual((await readdir(result.runtimeDirectory)).toSorted(), manifest.chunks.map(chunk => chunk.sha256 + ".bin").toSorted());
  for (const directory of [old, join(root, ".cache/images")]) {
    assert.deepEqual(await readFile(join(directory, staleAlpine.name)), staleAlpine.bytes);
  }
});

test("stages remote assets by image digest and rewrites only connect-src", async t => {
  const { root, manifest, images } = await fixture(t);
  const headersPath = join(root, "dist/_headers");
  const before = await readFile(headersPath, "utf8");
  const result = await deliverAssets({ root, origin: "https://images.example.test/", ...images });
  const stagedDirectory = join(root, ".cache/r2/ubuntu", manifest.sha256, "runtime");
  const after = await readFile(headersPath, "utf8");

  assert.equal(result.mode, "remote");
  assert.equal(result.origin, "https://images.example.test");
  assert.deepEqual((await readdir(stagedDirectory)).sort(), result.files.toSorted());
  assert.equal(
    after.replace("connect-src 'self' blob: https://images.example.test", "connect-src 'self' blob:"),
    before + "\n/assets/app-abc.js\n  Cache-Control: public, max-age=31536000, immutable\n",
  );
  assert.match(after, /connect-src 'self' blob: https:\/\/images\.example\.test;/);
  assert.doesNotMatch(after.match(/connect-src[^;]*/)[0], /https?:\/\/(?!images\.example\.test)/);
  await assert.rejects(readFile(join(root, "dist/runtime")), { code: "ENOENT" });
});

test("repeated staging produces the same cache rules and origin policy", async t => {
  for (const origin of ["", "https://images.example.test"]) {
    const { root, manifest, images } = await fixture(t);
    const path = join(root, "dist/_headers");
    await deliverAssets({ root, origin, ...images });
    const first = await readFile(path, "utf8");
    await deliverAssets({ root, origin, ...images });
    assert.equal(await readFile(path, "utf8"), first);
    assert.equal(first.match(/^\/runtime\//gm)?.length ?? 0, origin ? 0 : manifest.chunks.length);
    assert.equal(first.match(/^\/assets\//gm)?.length, 1);
  }
});

test("leaves unexpected changes to the generated headers untouched", async t => {
  const { root, images } = await fixture(t);
  const path = join(root, "dist/_headers");
  await writeFile(path, "keep me");
  await assert.rejects(deliverAssets({ root, origin: "", ...images }), /Unexpected dist\/_headers/);
  assert.equal(await readFile(path, "utf8"), "keep me");
  await assert.rejects(readdir(join(root, "dist/runtime")), { code: "ENOENT" });
});

test("fails without deleting unknown files already in dist/runtime", async t => {
  const { root, images } = await fixture(t);
  const runtime = join(root, "dist/runtime");
  await mkdir(runtime);
  await writeFile(join(runtime, "keep-me.txt"), "user data");

  await assert.rejects(deliverAssets({ root, origin: "", ...images }), /Unrecognised file in runtime directory/);
  assert.equal(await readFile(join(runtime, "keep-me.txt"), "utf8"), "user data");
});

test("rejects a corrupt source chunk before creating a runtime directory", async t => {
  const { root, manifest, images } = await fixture(t);
  await writeFile(join(root, ".cache/images", manifest.chunks[0].sha256 + ".bin"), "tampered");

  await assert.rejects(deliverAssets({ root, origin: "", ...images }), /failed size or SHA-256 verification/);
  await assert.rejects(readFile(join(root, "dist/runtime")), { code: "ENOENT" });
});

test("rejects unrecognised files in the remote staging directory", async t => {
  const { root, manifest, images } = await fixture(t);
  const runtime = join(root, ".cache/r2/ubuntu", manifest.sha256, "runtime");
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, "extra.bin"), "keep me");

  await assert.rejects(
    deliverAssets({ root, origin: "https://images.example.test", ...images }),
    /Unrecognised file in runtime directory/,
  );
  assert.equal(await readFile(join(runtime, "extra.bin"), "utf8"), "keep me");
});

test("rejects a valid Ubuntu image from a different release before staging", async t => {
  const { root } = await fixture(t);
  await assert.rejects(deliverAssets({ root, origin: "" }), /does not match the pinned image/);
  await assert.rejects(readdir(join(root, "dist/runtime")), { code: "ENOENT" });
});
