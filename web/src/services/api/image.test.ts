import assert from "node:assert/strict";
import test from "node:test";

import {
    applyImageGenerationParams,
    createChatImageBody,
    createImageRequestParams,
    formatUpstreamAIErrorMessage,
    geminiImageSettings,
    normalizeGeminiImageRatio,
    shouldUseNanoBananaChatEdit,
} from "./image";
import { resolveQualityDimensions, scaleExplicitSizeForQuality } from "@/components/image-settings-panel";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";

function makeConfig(overrides: Partial<AiConfig> = {}): AiConfig {
    return {
        ...defaultConfig,
        channelMode: "local",
        model: "nano-banana-3",
        imageModel: "nano-banana-3",
        activeChannelId: "grsai",
        imageChannelId: "grsai",
        localChannels: [
            {
                id: "grsai",
                protocol: "openai",
                name: "grsai",
                baseUrl: "https://api.grsai.ai/v1",
                apiKey: "test-key",
                models: ["nano-banana-3"],
            },
        ],
        ...overrides,
    };
}

test("geminiImageSettings resolves 2K/4K tiers for presets, custom sizes, and quality", () => {
    assert.deepEqual(geminiImageSettings("nano-banana-3", "auto", "1152x2048"), {
        aspectRatio: "9:16",
        imageSize: "2K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "auto", "2048x1152"), {
        aspectRatio: "16:9",
        imageSize: "2K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "auto", "3136x1344"), {
        aspectRatio: "21:9",
        imageSize: "2K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "auto", "3840x2160"), {
        aspectRatio: "16:9",
        imageSize: "4K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "low", "3840x2160"), {
        aspectRatio: "16:9",
        imageSize: "4K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "high", "3:4"), {
        aspectRatio: "3:4",
        imageSize: "4K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "medium", "auto"), {
        imageSize: "2K",
    });
    assert.deepEqual(geminiImageSettings("nano-banana-3", "auto", "auto"), {});
    assert.deepEqual(geminiImageSettings("nano-banana-3", "auto", ""), {});
    assert.deepEqual(geminiImageSettings("gemini-2.5-flash-image", "high", "16:9"), {
        aspectRatio: "16:9",
    });
    assert.equal(normalizeGeminiImageRatio(""), "");
    assert.equal(normalizeGeminiImageRatio("4:5"), "4:5");
});

test("applyImageGenerationParams includes aspect_ratio, image_size, and image_config for openai nano-banana", () => {
    const config = makeConfig({ quality: "high", size: "3:4" });
    const params = createImageRequestParams(config);
    const body: Record<string, unknown> = { model: config.model, prompt: "studio sneaker" };
    applyImageGenerationParams(body, config, params);

    assert.equal(body.size, "2496x3328");
    assert.equal(body.aspect_ratio, "3:4");
    assert.equal(body.image_size, "4K");
    assert.deepEqual(body.image_config, { aspect_ratio: "3:4", image_size: "4K" });
    assert.equal(body.quality, "high");
});

test("applyImageGenerationParams does not inject image_size/image_config for kie or apimart channels", () => {
    const config = makeConfig({
        quality: "high",
        size: "16:9",
        localChannels: [
            {
                id: "kie-ch",
                protocol: "kie",
                name: "kie",
                baseUrl: "https://api.kie.ai",
                apiKey: "test-key",
                models: ["nano-banana-3"],
            },
        ],
        activeChannelId: "kie-ch",
        imageChannelId: "kie-ch",
    });
    const params = createImageRequestParams(config);
    const body: Record<string, unknown> = { model: config.model, prompt: "studio sneaker" };
    applyImageGenerationParams(body, config, params);

    assert.equal(body.size, "3840x2160");
    assert.equal("image_size" in body, false);
    assert.equal("image_config" in body, false);
});

test("createChatImageBody preserves auto framing and sends image_config when size or quality is selected", () => {
    const autoConfig = makeConfig({ quality: "auto", size: "auto" });
    const autoBody = createChatImageBody(autoConfig, "edit shoe", ["data:image/png;base64,AAA"], createImageRequestParams(autoConfig));
    assert.equal("image_config" in autoBody, false);

    const sizedConfig = makeConfig({ quality: "medium", size: "9:16" });
    const sizedBody = createChatImageBody(sizedConfig, "edit shoe", ["data:image/png;base64,AAA"], createImageRequestParams(sizedConfig));
    assert.deepEqual(sizedBody.image_config, { aspect_ratio: "9:16", image_size: "2K" });
});

test("ImageSettingsPanel dimension helpers update W/H when switching quality tiers", () => {
    const high23 = resolveQualityDimensions("high", "2:3", { width: 1024, height: 1536 });
    assert.deepEqual(high23, { width: 2336, height: 3504 });
    assert.equal(`${high23.width}x${high23.height}`, createImageRequestParams(makeConfig({ quality: "high", size: "2:3" })).size);
    assert.deepEqual(resolveQualityDimensions("medium", "2:3", { width: 1024, height: 1536 }), { width: 1664, height: 2496 });
    assert.deepEqual(resolveQualityDimensions("high", "16:9", { width: 1920, height: 1080 }), { width: 3840, height: 2160 });
    assert.deepEqual(resolveQualityDimensions("auto", "2:3", { width: 1024, height: 1536 }), { width: 1024, height: 1536 });
    assert.equal(scaleExplicitSizeForQuality("1024x1536", "high"), "2336x3504");
    assert.equal(scaleExplicitSizeForQuality("2048x1152", "high"), "3840x2160");
    assert.equal(scaleExplicitSizeForQuality("3840x2160", "medium"), "2048x1152");
});

test("shouldUseNanoBananaChatEdit only routes openai nano-banana/nanobanana edits to chat completions", () => {
    assert.equal(shouldUseNanoBananaChatEdit(makeConfig({ model: "nano-banana-3" }), 1), true);
    assert.equal(shouldUseNanoBananaChatEdit(makeConfig({ model: "nanobanana3" }), 1), true);
    assert.equal(shouldUseNanoBananaChatEdit(makeConfig({ model: "nano-banana-3" }), 0), false);
    const apimartConfig = makeConfig({
        model: "nano-banana-3",
        activeChannelId: "apimart-ch",
        imageChannelId: "apimart-ch",
        localChannels: [{ id: "apimart-ch", protocol: "apimart", name: "APIMart", baseUrl: "https://api.apimart.ai/v1", apiKey: "k", models: ["nano-banana-3"] }],
    });
    assert.equal(shouldUseNanoBananaChatEdit(apimartConfig, 1), false);
    const kieConfig = makeConfig({
        model: "nano-banana-3",
        activeChannelId: "kie-ch",
        imageChannelId: "kie-ch",
        localChannels: [{ id: "kie-ch", protocol: "kie", name: "KIE", baseUrl: "https://api.kie.ai", apiKey: "k", models: ["nano-banana-3"] }],
    });
    assert.equal(shouldUseNanoBananaChatEdit(kieConfig, 1), false);
});

test("formatUpstreamAIErrorMessage clarifies insufficient credits without losing raw detail", () => {
    const formatted = formatUpstreamAIErrorMessage("insufficient credits");
    assert.match(formatted, /上游模型渠道余额\/积分不足/);
    assert.match(formatted, /insufficient credits/);
    assert.equal(formatUpstreamAIErrorMessage(formatted), formatted);
    assert.equal(formatUpstreamAIErrorMessage("rate limit exceeded"), "rate limit exceeded");
});
