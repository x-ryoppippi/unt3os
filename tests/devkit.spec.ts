import { expect, test } from "@playwright/test";
import { encodeRepro } from "../src/repro";
import images from "../scripts/images.json" with { type: "json" };

test("uses the offline toolchain to inspect a fixture and review a real Git diff", async ({ page, baseURL }) => {
  const script = `set -eu
unt3os doctor --json | jq -e '.tools | .bash and .git and .rg and .python3 and .jq and (.node | not)'
git --version
python3 -c 'import json, pathlib, sqlite3, ssl, sys, urllib.request; print("Python", sys.version.split()[0], "stdlib OK")'
git init -q
git add input.txt
git -c user.name=Test -c user.email=test@example.invalid commit -qm snapshot
git log -1 --format=%s
printf 'two\\n' >> input.txt
git diff -- input.txt | rg '^\\+two$'
git status --porcelain`;
  const fragment = await encodeRepro({ script, input: "one\n", image: images.ubuntu.sha256 });
  const requests: string[] = [];
  page.on("request", request => {
    if (/^https?:/.test(request.url())) requests.push(new URL(request.url()).origin);
  });
  await page.goto("/repro" + fragment);
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  const result = page.getByRole("region", { name: "Run result" });
  await expect(result).toContainText("Exit 0", { timeout: 30_000 });
  await expect(result).toContainText("git version");
  await expect(result).toContainText("stdlib OK");
  await expect(result).toContainText("snapshot");
  await expect(result).toContainText("+two");
  await expect(result).toContainText("M input.txt");
  const origins = new Set([new URL(baseURL!).origin]);
  if (process.env.UNT3OS_IMAGE_ORIGIN) origins.add(new URL(process.env.UNT3OS_IMAGE_ORIGIN).origin);
  expect(requests.every(value => origins.has(value))).toBe(true);
});
