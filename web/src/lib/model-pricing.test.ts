import assert from "node:assert/strict";
import test from "node:test";
import { formatCny, formatCreditsPrice } from "./model-pricing.ts";

test("formatCny 按 3 位精度裁掉尾零", () => {
    assert.equal(formatCny(600), "¥0.048");
    assert.equal(formatCny(440), "¥0.035");
    assert.equal(formatCny(1000), "¥0.08");
    assert.equal(formatCny(2000), "¥0.16");
    assert.equal(formatCny(10000), "¥0.8");
    assert.equal(formatCny(18000), "¥1.44");
});

test("formatCreditsPrice 拼接积分与人民币", () => {
    assert.equal(formatCreditsPrice(600), "600点 ≈¥0.048");
    assert.equal(formatCreditsPrice(2700), "2700点 ≈¥0.216");
});
