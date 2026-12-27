import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export default defineConfig({
  plugins: [solid()],
  server: { headers },
  preview: { headers },
  build: { target: "esnext" },
});
