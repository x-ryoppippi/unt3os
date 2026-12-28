import assert from "node:assert/strict";
import test from "node:test";
import boot from "../src/bootBlocks.json" with { type: "json" };
import pins from "../scripts/images.json" with { type: "json" };

for (const name of ["ubuntu", "agent"] as const) {
  test(`the ${name} boot prefetch list belongs to the pinned image`, () => {
    const { sha256, blocks, tools } = boot[name];
    assert.equal(sha256, pins[name].sha256, "Run node scripts/trace-boot.mjs after changing the image");
    assert.equal(new Set(blocks).size, blocks.length);
    assert.ok(blocks.includes(0));
    assert.ok([...blocks, ...tools].every(index => Number.isSafeInteger(index) && index >= 0));
  });
}
