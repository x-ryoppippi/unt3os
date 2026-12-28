// Prepares an exported root filesystem archive for mkfs.erofs.
// It gives the root directory an owner. Otherwise mkfs uses whoever runs the build.
// It also appends hard links to the files a guest reads first, in a directory that sorts before all others.
// mkfs.erofs stores compressed data in path order, once per inode, so those files end up side by side.
import { open, readFile } from "node:fs/promises";

const [path, list] = process.argv.slice(2);
if (!list) throw new Error("Usage: node link-first.mjs ARCHIVE LIST");
const folder = ".first";
const block = 512;
const text = (bytes, start, length) => bytes.toString("utf8", start, start + length).replace(/\0.*$/su, "");
const clean = name => name.replace(/^\.?\/+|\/+$/gu, "");

const archive = await open(path, "r+");
const { size: total } = await archive.stat();
const files = new Set();
let end = 0;
let longName;
while (end < total) {
  const header = Buffer.alloc(block);
  await archive.read(header, 0, block, end);
  if (header.every(byte => byte === 0)) break;
  if (header[124] & 0x80) throw new Error("Unsupported large archive member");
  const type = String.fromCharCode(header[156] || 48);
  const size = Number.parseInt(text(header, 124, 12), 8) || 0;
  if ("xL".includes(type)) {
    const data = Buffer.alloc(size);
    await archive.read(data, 0, size, end + block);
    longName = type === "L" ? text(data, 0, size) : /(?:^|\n)\d+ path=([^\n]+)\n/u.exec(data.toString("utf8"))?.[1];
  } else if (type !== "K") {
    const prefix = text(header, 257, 5) === "ustar" ? text(header, 345, 155) : "";
    if (type === "0" || type === "1") files.add(clean(longName ?? (prefix ? prefix + "/" : "") + text(header, 0, 100)));
    longName = undefined;
  }
  end += block + Math.ceil(size / block) * block;
}

function entry(name, type, link = "") {
  const header = Buffer.alloc(block);
  header.write(name, 0);
  header.write(type === "5" ? "0000755\0" : "0000644\0", 100);
  for (const at of [108, 116]) header.write("0000000\0", at);
  for (const at of [124, 136]) header.write("00000000000\0", at);
  header.write("        ", 148);
  header.write(type, 156);
  header.write(link, 157);
  header.write("ustar\x0000", 257);
  header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148);
  return header;
}

const wanted = [...new Set((await readFile(list, "utf8")).split("\n").map(clean))]
  .filter(name => files.has(name) && Buffer.byteLength(name) <= 100);
if (!wanted.length) throw new Error("No listed file is in the archive");
const links = wanted.map((name, index) => entry(folder + "/" + String(index).padStart(4, "0"), "1", name));
const added = Buffer.concat([entry("./", "5"), entry(folder + "/", "5"), ...links, Buffer.alloc(2 * block)]);
await archive.write(added, 0, added.length, end);
await archive.truncate(end + added.length);
await archive.close();
process.stderr.write(`Linked ${wanted.length} files to store them first\n`);
