import assert from "node:assert/strict";
import test from "node:test";
import { formatCny, formatCreditsPrice, isVideoPriced, modelPriceLabel, videoCredits } from "./model-pricing";

test("formatCny 按 3 位精度裁掉尾零", () => {
    assert.equal(formatCny(600), "¥0.048");
    assert.equal(formatCny(440), "¥0.035");
    assert.equal(formatCny(1000), "¥0.08");
    assert.equal(formatCny(2000), "¥0.16");
    assert.equal(formatCny(10000), "¥0.8");
    assert.equal(formatCny(18000), "¥1.44");
});

test("formatCny 对非法输入返回空串，绝不输出 ¥0 / ¥NaN / 科学计数法", () => {
    assert.equal(formatCny(Number.NaN), "");
    assert.equal(formatCny(Number.POSITIVE_INFINITY), "");
    assert.equal(formatCny(Number.NEGATIVE_INFINITY), "");
    assert.equal(formatCny(0), "");
    assert.equal(formatCny(-600), "");
    assert.ok(!formatCny(600).includes("0.000"), "不得出现 ¥0.000");
    assert.equal(formatCny(2_500_000_000), "¥200000");
});

test("formatCny 三位精度下舍成 0 时给区间下界而不是 ¥0", () => {
    assert.equal(formatCny(1), "¥<0.001");
    assert.equal(formatCny(6), "¥<0.001");
});

test("formatCreditsPrice 拼接积分与人民币", () => {
    assert.equal(formatCreditsPrice(600), "600点 ≈¥0.048");
    assert.equal(formatCreditsPrice(2700), "2700点 ≈¥0.216");
    assert.equal(formatCreditsPrice(Number.NaN), "");
    assert.equal(formatCreditsPrice(0), "");
});

test("modelPriceLabel 带时长单位，未知模型返回空串", () => {
    assert.equal(modelPriceLabel("wan-3.0"), "2700点 ≈¥0.216/10秒");
    assert.equal(modelPriceLabel("gpt-image-2.5"), "600点 ≈¥0.048");
    assert.equal(modelPriceLabel("no-such-model"), "");
    assert.equal(modelPriceLabel(""), "");
});

test("isVideoPriced 只认按 10 秒计价的模型", () => {
    assert.equal(isVideoPriced("wan-3.0"), true);
    assert.equal(isVideoPriced("minimax-h3"), true);
    assert.equal(isVideoPriced("gpt-image-2.5"), false);
    assert.equal(isVideoPriced("no-such-model"), false);
});

test("videoCredits 按 10 秒基准折算实际时长", () => {
    assert.equal(videoCredits("wan-3.0", "720p", 10), 5400);
    assert.equal(videoCredits("wan-3.0", "720p", 5), 2700);
    assert.equal(videoCredits("wan-3.0", "1080p", 5), 5400);
    assert.equal(videoCredits("minimax-h3", "768p", 5), 700);
    assert.equal(videoCredits("wan-3.0", "720p", 0), undefined);
    assert.equal(videoCredits("wan-3.0", "720p", Number.NaN), undefined);
    assert.equal(videoCredits("wan-3.0", "720p", Number.POSITIVE_INFINITY), undefined);
    assert.equal(videoCredits("gpt-image-2.5", "720p", 5), undefined);
    assert.equal(videoCredits("no-such-model", "720p", 5), undefined);
});
