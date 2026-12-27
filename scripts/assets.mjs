import pins from "./images.json" with { type: "json" };
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { release, sha256: checksum, size, name } = pins.alpine;
const url = `https://github.com/pithings/unkernel/releases/download/${release}/alpine.erofs`;
const output = new URL("../.cache/images/" + name, import.meta.url);
const outputPath = fileURLToPath(output);
const check = process.argv.includes("--check");

function verify(bytes) {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (bytes.byteLength !== size || actual !== checksum) {
    throw new Error(`Unexpected Alpine image (size ${bytes.byteLength}, SHA-256 ${actual})`);
  }
}

if (!check) await mkdir(dirname(outputPath), { recursive: true });

let cached;
try {
  cached = await readFile(outputPath);
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

if (cached) {
  try {
    verify(cached);
  } catch (error) {
    throw new Error(`${error.message} in ${outputPath}. Remove the invalid cached file and rerun the asset command.`, { cause: error });
  }

  process.stdout.write(`${outputPath} is verified\n`);
} else if (check) {
  throw new Error(`Alpine image is missing at ${outputPath}. Run the asset command to download it.`);
} else {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download Alpine image: HTTP ${response.status}`);

  const bytes = Buffer.from(await response.arrayBuffer());
  verify(bytes);

  const temporary = join(dirname(outputPath), `.alpine-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o644 });
    await rename(temporary, outputPath);
  } finally {
    await rm(temporary, { force: true });
  }

  process.stdout.write(`Downloaded and verified ${outputPath}\n`);
}
