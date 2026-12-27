import { lstat, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import pins from "./images.json" with { type: "json" };
import { encodeRepro, serialiseRepro } from "../src/repro.ts";

const usage = "Usage: pnpm repro [--origin https://example.org] [--json] run.sh [input.txt]";

async function text(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 24 * 1024) throw new Error("Choose a regular file of at most 24 KiB.");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(path));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      origin: { type: "string", default: "http://127.0.0.1:5213" },
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length < 1 || positionals.length > 2) throw new Error(usage);
  const base = new URL(values.origin);
  const local = base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if ((!local && base.protocol !== "https:") || base.username || base.password || base.pathname !== "/" ||
      base.search || base.hash) throw new Error("Use an HTTPS origin or an HTTP loopback address.");
  const [script, input] = positionals;
  const data = {
    image: pins.ubuntu.sha256,
    script: await text(script),
    input: input ? await text(input) : "",
  };
  if (values.json) process.stdout.write(serialiseRepro(data));
  else console.log(base.origin + "/repro" + await encodeRepro(data));
}

main().catch(reason => {
  console.error(reason instanceof Error ? reason.message : "Unable to prepare reproduction.");
  process.exitCode = 1;
});
