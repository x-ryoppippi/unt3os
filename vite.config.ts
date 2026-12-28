import { readFileSync } from "node:fs";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";
import { imageOrigin } from "./scripts/delivery.mjs";

const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export default defineConfig({
  plugins: [
    solid(),
    {
      // The disk worker needs a stable root URL to control the whole app.
      name: "disk-worker",
      buildStart() {
        if (this.environment.mode !== "build") return;
        this.emitFile({ type: "chunk", id: "src/diskWorker.ts", fileName: "disk-sw.js" });
      },
      configureServer(server) {
        server.middlewares.use("/disk-sw.js", (_request, response) => {
          response.writeHead(200, { ...headers, "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
          response.end('import "/src/diskWorker.ts";');
        });
      },
    },
    {
      name: "public-files",
      apply: "build",
      generateBundle() {
        for (const fileName of ["_headers", "mark.svg", "og.jpg"]) {
          this.emitFile({ type: "asset", fileName, source: readFileSync("public/" + fileName) });
        }
      },
    },
  ],
  define: { __IMAGE_ORIGIN__: JSON.stringify(imageOrigin()) },
  server: { headers, port: 5213, host: "127.0.0.1" },
  preview: { headers },
  build: {
    target: "esnext",
    copyPublicDir: false,
    license: { fileName: ".vite/license.md" },
  },
});
