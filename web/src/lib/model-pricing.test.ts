import assert from "node:assert/strict";
import test from "node:test";
import { formatCny, formatCreditsPrice, videoCredits } from "./model-pricing";

test("formatCny 按 3 位精度裁掉尾零", () => {
    assert.equal(formatCny(600), "¥0.048");
    assert.equal(formatCny(440), "¥0.035");
    assert.equal(formatCny(1000), "¥0.08");
    assert.equal(formatCny(2000), "¥0.16");
    assert.equal(formatCny(10000), "¥0.8");
    assert.equal(formatCny(18000), "¥1.44");
});

test("formatCny 对非法输入不输出 NaN 或科学计数法", () => {
    assert.equal(formatCny(Number.NaN), "¥—");
    assert.equal(formatCny(Number.POSITIVE_INFINITY), "¥—");
    assert.equal(formatCny(2_500_000_000), "¥200000");
});

test("formatCreditsPrice 拼接积分与人民币", () => {
    assert.equal(formatCreditsPrice(600), "600点 ≈¥0.048");
    assert.equal(formatCreditsPrice(2700), "2700点 ≈¥0.216");
});

test("videoCredits 按 10 秒基准折算实际时长", () => {
    assert.equal(videoCredits("wan-3.0", "720p", 10), 5400);
    assert.equal(videoCredits("wan-3.0", "720p", 5), 2700);
    assert.equal(videoCredits("wan-3.0", "1080p", 5), 5400);
    assert.equal(videoCredits("minimax-h3", "768p", 5), 700);
    assert.equal(videoCredits("wan-3.0", "720p", 0), undefined);
    assert.equal(videoCredits("gpt-image-2.5", "720p", 5), undefined);
    assert.equal(videoCredits("no-such-model", "720p", 5), undefined);
});
