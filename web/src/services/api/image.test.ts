import assert from "node:assert/strict";
import test from "node:test";

import {
    applyImageGenerationParams,
    createChatImageBody,
    createImageRequestParams,
    geminiImageSettings,
    normalizeGeminiImageRatio,
} from "./image";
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
