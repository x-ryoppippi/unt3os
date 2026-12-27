import type { HttpDiskSpec } from "unkernel/web";
import ubuntu from "../.cache/ubuntu/manifest.json";
import type { Image } from "./guest";

declare const __IMAGE_ORIGIN__: string;
const imageRoot = __IMAGE_ORIGIN__
  ? __IMAGE_ORIGIN__ + "/" + ubuntu.sha256 + "/runtime/"
  : import.meta.env.DEV ? "/.cache/images/" : "/runtime/";

const alpine = {
  size: 4_046_848,
  sha256: "562fe5903b78ff621cb06ba89c16a07a62eb951fbbad3a2873975a09541c28bc",
};

export async function loadDisk(image: Image, signal: AbortSignal, progress: (percent: number) => void): Promise<HttpDiskSpec> {
  const blocks = image === "ubuntu" ? ubuntu.chunks : [alpine];
  const size = image === "ubuntu" ? ubuntu.size : alpine.size;
  let loaded = 0;
  const parts = await Promise.all(blocks.map(async block => {
    const name = image === "ubuntu" ? block.sha256 + ".bin" : "alpine-562fe590.erofs";
    const digest = Uint8Array.fromHex(block.sha256);
    const response = await fetch(imageRoot + name, {
      signal,
      credentials: "omit",
      redirect: "error",
      integrity: "sha256-" + digest.toBase64(),
    });
    if (!response.ok) throw new Error("Image download failed: " + response.status);
    const part = await response.blob();
    if (part.size !== block.size) throw new Error("Incomplete Linux image");
    loaded += part.size;
    progress(Math.floor(loaded * 100 / size));
    return part;
  }));

  signal.throwIfAborted();
  // A Blob gives the SDK byte ranges without a Cloudflare Worker or a network-facing guest.
  const url = URL.createObjectURL(new Blob(parts));
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  return { kind: "http", url, readOnly: true };
}
