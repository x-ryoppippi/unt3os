import type { CloudflareConfig } from "cf/config";

export default {
  accountId: "a2b8b26fa722742bc36a159fc3b009fb",
  worker: {
    name: "unt3os",
    compatibilityDate: "2026-12-27",
    domains: ["unt3os.ryoppippi.com", "t3os.ryoppippi.com"],
    previewUrls: false,
    assets: { notFoundHandling: "single-page-application" },
  },
} satisfies CloudflareConfig;
