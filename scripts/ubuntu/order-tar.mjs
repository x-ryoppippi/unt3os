// Moves the files a guest reads first to the front of a root filesystem archive.
// mkfs.erofs stores data in archive order, so they end up next to each other on the disk.
import { open, readFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { once } from "node:events";

const [input, list, output] = process.argv.slice(2);
if (!output) throw new Error("Usage: node order-tar.mjs INPUT LIST OUTPUT");
const block = 512;
const text = (bytes, start, length) => bytes.toString("utf8", start, start + length).replace(/\0.*$/su, "");
const clean = name => name.replace(/^\.?\/+|\/+$/gu, "");

const archive = await open(input);
const { size: total } = await archive.stat();
const members = [];
let offset = 0;
let start = 0;
let named = {};
while (offset < total) {
  const header = Buffer.alloc(block);
  await archive.read(header, 0, block, offset);
  if (header.every(byte => byte === 0)) break;
  const type = String.fromCharCode(header[156] || 48);
  if (header[124] & 0x80) throw new Error("Unsupported large archive member");
  const size = Number.parseInt(text(header, 124, 12), 8) || 0;
  const next = offset + block + Math.ceil(size / block) * block;
  if ("xgLK".includes(type)) {
    const data = Buffer.alloc(size);
    await archive.read(data, 0, size, offset + block);
    if (type === "g") throw new Error("Unsupported global archive header");
    if (type === "L") named.path = text(data, 0, size);
    if (type === "K") named.link = text(data, 0, size);
    if (type === "x") {
      for (let at = 0; at < size;) {
        const space = data.indexOf(32, at);
        const length = Number(data.toString("latin1", at, space));
        const [key, value] = data.toString("utf8", space + 1, at + length - 1).split(/=(.*)/su);
        if (key === "path") named.path = value;
        if (key === "linkpath") named.link = value;
        if (key === "size") throw new Error("Unsupported large archive member");
        at += length;
      }
    }
  } else {
    const prefix = text(header, 257, 5) === "ustar" ? text(header, 345, 155) : "";
    const path = clean(named.path ?? (prefix ? prefix + "/" : "") + text(header, 0, 100));
    members.push({ path, link: clean(named.link ?? text(header, 157, 100)), type, start, end: next });
    named = {};
    start = next;
  }
  offset = next;
}

const byPath = new Map(members.map(member => [member.path, member]));
const first = new Set();
for (const line of (await readFile(list, "utf8")).split("\n")) {
  let member = byPath.get(clean(line));
  if (member?.type === "1") member = byPath.get(member.link);
  if (member?.type === "0") first.add(member);
}
if (!first.size) throw new Error("No listed file is in the archive");
const directories = members.filter(({ type }) => type === "5");
const rest = members.filter(member => member.type !== "5" && !first.has(member));

const target = createWriteStream(output, { flags: "wx" });
for (const { start, end } of [...directories, ...first, ...rest]) {
  for (let at = start; at < end;) {
    const bytes = Buffer.alloc(Math.min(1024 * 1024, end - at));
    const { bytesRead } = await archive.read(bytes, 0, bytes.length, at);
    if (bytesRead !== bytes.length) throw new Error("Truncated archive");
    if (!target.write(bytes)) await once(target, "drain");
    at += bytes.length;
  }
}
target.end(Buffer.alloc(2 * block));
await once(target, "finish");
await archive.close();
process.stderr.write(`Placed ${first.size} files first of ${members.length} archive members\n`);
