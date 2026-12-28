import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { CHUNK_SIZE, DISK_BLOCK_SIZE, packImage } from "../scripts/pack.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

const digests = manifest => manifest.digests.match(/.{64}/g);

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), "unt3os-pack-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("packs a large image into verified fixed-size pieces and a manifest", async (t) => {
  const root = await sandbox(t);
  const input = join(root, "ubuntu.erofs");
  const outputDir = join(root, "runtime");
  const manifestPath = join(outputDir, "ubuntu.json");
  const image = Buffer.alloc(CHUNK_SIZE * 2 + 137);
  for (let index = 0; index < image.byteLength; index++) image[index] = (index * 31 + 17) % 251;
  await writeFile(input, image);

  const manifest = await packImage(input, { outputDir, manifestPath });
  assert.deepEqual(manifest, {
    sha256: hash(image),
    size: image.byteLength,
    chunkSize: CHUNK_SIZE,
    digests: hash(image.subarray(0, CHUNK_SIZE)) + hash(image.subarray(CHUNK_SIZE, CHUNK_SIZE * 2)) + hash(image.subarray(CHUNK_SIZE * 2)),
  });
  assert.deepEqual(JSON.parse(await readFile(manifestPath, "utf8")), manifest);

  const restored = Buffer.concat(await Promise.all(digests(manifest).map(sha256 => readFile(join(outputDir, `${sha256}.bin`)))));
  assert.deepEqual(restored, image);
  assert.equal(hash(restored), manifest.sha256);
});

test("keeps an unchanged image manifest in place and publishes changed bytes", async (t) => {
  const root = await sandbox(t);
  const input = join(root, "ubuntu.erofs");
  const outputDir = join(root, "runtime");
  const manifestPath = join(outputDir, "ubuntu.json");
  await writeFile(input, "first");
  const initial = await packImage(input, { outputDir });
  await utimes(manifestPath, 1, 1);
  const before = await stat(manifestPath);

  assert.deepEqual(await packImage(input, { outputDir }), initial);
  const after = await stat(manifestPath);
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeMs, before.mtimeMs);

  await writeFile(input, "other");
  const changed = await packImage(input, { outputDir });
  assert.notEqual(changed.sha256, initial.sha256);
  assert.deepEqual(JSON.parse(await readFile(manifestPath, "utf8")), changed);
});

test("leaves a linked manifest and its target untouched", async (t) => {
  const root = await sandbox(t);
  const input = join(root, "ubuntu.erofs");
  const manifestPath = join(root, "manifest.json");
  await writeFile(input, "image");
  await symlink(input, manifestPath);

  await assert.rejects(packImage(input, { outputDir: root, manifestPath }), /regular Ubuntu manifest/);
  assert.equal(await readFile(manifestPath, "utf8"), "image");
  assert.equal(await readFile(input, "utf8"), "image");
});

test("deduplicates equal content-addressed chunks", async (t) => {
  const root = await sandbox(t);
  const input = join(root, "ubuntu.erofs");
  const outputDir = join(root, "runtime");
  const block = Buffer.alloc(CHUNK_SIZE, 42);
  await writeFile(input, Buffer.concat([block, block]));

  const manifest = await packImage(input, { outputDir });
  assert.deepEqual(digests(manifest), [hash(block), hash(block)]);
  assert.deepEqual(await readdir(outputDir), [hash(block) + ".bin", "ubuntu.json"].sort());
});

test("refuses an empty image", async (t) => {
  const root = await sandbox(t);
  const input = join(root, "empty.erofs");
  await mkdir(join(root, "runtime"));
  await writeFile(input, new Uint8Array());

  await assert.rejects(packImage(input, { outputDir: join(root, "runtime") }), /non-empty regular file/);
});

test("refuses to trust an invalid generated chunk with a matching name", async (t) => {
  const root = await sandbox(t);
  const input = join(root, "ubuntu.erofs");
  const outputDir = join(root, "runtime");
  const image = Buffer.from("valid image bytes");
  await writeFile(input, image);
  const manifest = await packImage(input, { outputDir });

  await writeFile(join(outputDir, `${digests(manifest)[0]}.bin`), "corrupt cache");
  await assert.rejects(packImage(input, { outputDir }), /Invalid cached Ubuntu image chunk/);
});

test("the CLI packs both pinned images into one shared pool", async t => {
  const root = await sandbox(t);
  const script = join(root, "pack.mjs");
  await copyFile(new URL("../scripts/pack.mjs", import.meta.url), script);
  const block = Buffer.alloc(DISK_BLOCK_SIZE, 42);
  const pins = {};
  const expected = new Set([hash(block) + ".bin"]);
  for (const name of ["ubuntu", "agent"]) {
    const directory = join(root, ".cache", name);
    await mkdir(directory, { recursive: true });
    const image = Buffer.concat([block, Buffer.from(name)]);
    await writeFile(join(directory, name + ".erofs"), image);
    pins[name] = { sha256: hash(image) };
    expected.add(hash(name) + ".bin");
  }
  const run = () => promisify(execFile)(process.execPath, [script], { cwd: root });
  const config = join(root, "images.json");
  await writeFile(config, JSON.stringify({ ubuntu: pins.ubuntu }));
  await assert.rejects(run(), /Invalid Agent pin/);
  await writeFile(config, JSON.stringify({ ...pins, agent: pins.ubuntu }));
  await assert.rejects(run(), /Unexpected Agent digest/);
  await assert.rejects(readFile(join(root, ".cache/agent/manifest.json")), { code: "ENOENT" });

  await writeFile(config, JSON.stringify(pins));
  await run();
  assert.deepEqual(new Set(await readdir(join(root, ".cache/images"))), expected);
  for (const [name, pin] of Object.entries(pins)) {
    const manifest = JSON.parse(await readFile(join(root, ".cache", name, "manifest.json"), "utf8"));
    assert.equal(manifest.sha256, pin.sha256);
    assert.equal(manifest.chunkSize, DISK_BLOCK_SIZE);
    assert.deepEqual(digests(manifest), [hash(block), hash(name)]);
  }
});

test("refuses linked image inputs and cached chunks even when the bytes match", async t => {
  const root = await sandbox(t);
  const input = join(root, "agent.erofs");
  const link = join(root, "linked.erofs");
  await writeFile(input, "agent");
  await symlink(input, link);
  await assert.rejects(packImage(link, { outputDir: root }), /non-empty regular file/);
  const outputDir = join(root, "linked-output");
  await symlink(root, outputDir);
  await assert.rejects(packImage(input, { outputDir }), /regular directory/);
  await symlink(input, join(root, hash("agent") + ".bin"));
  await assert.rejects(packImage(input, { outputDir: root }), /regular Ubuntu image chunk/);
});
