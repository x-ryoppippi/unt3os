import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { deliverAssets, imageOrigin } from "../scripts/delivery.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const blocks = ({ size, chunkSize, digests }) => digests.match(/.{64}/g).map((sha256, index) => ({
  sha256, size: Math.min(chunkSize, size - index * chunkSize),
}));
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
    digests: chunkManifest.map(chunk => chunk.sha256).join(""),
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
  assert.deepEqual(files.toSorted(), blocks(manifest).map(chunk => chunk.sha256 + ".bin").toSorted());
  assert.ok(!files.includes(staleAlpine.name));
  assert.ok(files.every(file => file !== "manifest.json" && file !== "ubuntu.json"));
  for (const chunk of blocks(manifest)) {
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
  assert.deepEqual((await readdir(result.runtimeDirectory)).toSorted(), blocks(manifest).map(chunk => chunk.sha256 + ".bin").toSorted());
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
    assert.doesNotMatch(first, /^\/runtime\//m);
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
  await writeFile(join(root, ".cache/images", blocks(manifest)[0].sha256 + ".bin"), "tampered");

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

async function bothImages(t) {
  const { root, manifest: ubuntu, images } = await fixture(t);
  const bytes = Buffer.from("agent");
  const chunk = { sha256: hash(bytes), size: bytes.length };
  const shared = blocks(ubuntu)[0];
  const block = await readFile(join(root, ".cache/images", shared.sha256 + ".bin"));
  const agent = {
    sha256: hash(Buffer.concat([block, bytes])),
    size: shared.size + chunk.size,
    chunkSize: shared.size,
    digests: shared.sha256 + chunk.sha256,
  };
  await mkdir(join(root, ".cache/agent"));
  await writeFile(join(root, ".cache/agent/manifest.json"), JSON.stringify(agent));
  await writeFile(join(root, ".cache/images", chunk.sha256 + ".bin"), bytes);
  return { root, ubuntu, agent, images: { ...images, agentSha256: agent.sha256 } };
}

const filenames = manifest => blocks(manifest).map(chunk => chunk.sha256 + ".bin");

test("bundles the exact union once and leaves image blocks out of the limited cache rules", async t => {
  const { root, ubuntu, agent, images } = await bothImages(t);
  const expected = new Set([...filenames(ubuntu), ...filenames(agent)]);
  for (let pass = 0; pass < 2; pass++) {
    const result = await deliverAssets({ root, origin: "", ...images });
    assert.deepEqual(new Set(result.files), expected);
    assert.deepEqual(new Set(await readdir(join(root, "dist/runtime"))), expected);
    const headers = await readFile(join(root, "dist/_headers"), "utf8");
    assert.deepEqual(headers.match(/^\/\S+$/gm), ["/*", "/assets/app-abc.js"]);
  }
});

test("the CLI requires all three pins and stages separate R2 prefixes while preserving local inference", async t => {
  const { root, ubuntu, agent } = await bothImages(t);
  const script = join(root, "delivery.mjs");
  await copyFile(new URL("../scripts/delivery.mjs", import.meta.url), script);
  const origin = "https://images.example.test";
  const endpoint = "http://127.0.0.1:11434/api/show http://127.0.0.1:11434/v1/chat/completions";
  const template = await readFile(join(root, "public/_headers"), "utf8");
  for (const directory of ["public", "dist"]) {
    await writeFile(join(root, directory, "_headers"), template.replace("blob:;", "blob: " + endpoint + ";"));
  }
  const run = () => promisify(execFile)(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, UNT3OS_IMAGE_ORIGIN: origin },
  });
  await writeFile(join(root, "images.json"), JSON.stringify({ ubuntu }));
  await assert.rejects(run(), /Invalid image pins/);
  await writeFile(join(root, "images.json"), JSON.stringify({ ubuntu, agent }));
  await mkdir(join(root, "opencode"));
  const release = join(root, "opencode/release.json");
  await writeFile(release, "{}");
  await assert.rejects(run(), /Invalid OpenCode pin/);
  const archive = Buffer.from("compressed package");
  const opencode = { sha256: hash(archive), size: archive.length, chunkSize: archive.length,
    digests: hash(archive) };
  await writeFile(release, JSON.stringify({ sha256: opencode.sha256 }));
  await mkdir(join(root, ".cache/opencode"));
  await writeFile(join(root, ".cache/opencode/manifest.json"), JSON.stringify(opencode));
  await writeFile(join(root, ".cache/images", hash(archive) + ".bin"), archive);
  await run();
  await run();
  for (const [name, manifest] of Object.entries({ ubuntu, agent, opencode })) {
    const directory = join(root, ".cache/r2", name, manifest.sha256, "runtime");
    assert.deepEqual((await readdir(directory)).sort(), filenames(manifest).sort());
    for (const file of filenames(manifest)) assert.equal(hash(await readFile(join(directory, file))) + ".bin", file);
  }
  const headers = await readFile(join(root, "dist/_headers"), "utf8");
  assert.equal(headers.match(/connect-src[^;]+/)[0], "connect-src 'self' blob: " + endpoint + " " + origin);
  assert.doesNotMatch(headers, /^\/runtime\//m);
  await assert.rejects(readdir(join(root, "dist/runtime")), { code: "ENOENT" });
});

test("verifies the agent pin, chunk bytes and assembled digest before staging either image", async t => {
  const { root, ubuntu, agent, images } = await bothImages(t);
  const options = { root, origin: "https://images.example.test", ...images };
  await assert.rejects(deliverAssets({ ...options, agentSha256: ubuntu.sha256 }), /does not match the pinned image/);
  const path = join(root, ".cache/agent/manifest.json");
  await writeFile(path, JSON.stringify({ ...agent, sha256: ubuntu.sha256 }));
  await assert.rejects(deliverAssets({ ...options, agentSha256: ubuntu.sha256 }), /digest does not match its chunks/);
  await writeFile(path, JSON.stringify(agent));
  await writeFile(join(root, ".cache/images", filenames(agent)[1]), "wrong");
  await assert.rejects(deliverAssets(options), /failed size or SHA-256 verification/);
  await assert.rejects(readdir(join(root, ".cache/r2")), { code: "ENOENT" });
});

test("refuses symlinks in agent sources and remote staging paths", async t => {
  const { root, agent, images } = await bothImages(t);
  const options = { root, origin: "https://images.example.test", ...images };
  const r2 = join(root, ".cache/r2");
  await mkdir(r2);
  await symlink(join(root, "public"), join(r2, "agent"));
  await assert.rejects(deliverAssets(options), /regular directory/);
  assert.deepEqual(await readdir(join(root, "public")), ["_headers"]);

  const path = join(root, ".cache/images", filenames(agent)[1]);
  await rename(path, path + ".original");
  await symlink(path + ".original", path);
  await assert.rejects(deliverAssets(options), /regular Agent image chunk/);
});

test("rejects ambiguous or unrecognised local connect-src policies", async t => {
  const { root, images } = await fixture(t);
  const path = join(root, "public/_headers");
  const template = await readFile(path, "utf8");
  for (const policy of ["blob:; connect-src *;", "blob: https://unexpected.example;"]) {
    await writeFile(path, template.replace("blob:;", policy));
    await assert.rejects(deliverAssets({ root, origin: "https://images.example.test", ...images }), /exactly one local connect-src/);
  }
});
