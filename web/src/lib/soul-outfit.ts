import { isWorkflowProtocol } from "@/lib/model-channel";
import { normalizeLocalChannels, type AiConfig } from "@/stores/use-config-store";

export type ImageModelRole = "default" | "photo_base" | "product_edit";

export const CLOTHING_SWAP_INSTRUCTION = "Only replace the clothing with the garment reference. Keep the person, hair, pose, camera, scene, and lighting unchanged.";

export function isSoulImageModel(model: string) {
    const name = model.toLowerCase();
    return !name.includes("video") && (name.includes("soul") || name.includes("higgsfield"));
}

export function isClothingEditModel(model: string) {
    const name = model.toLowerCase();
    if (!name || name.includes("video") || isSoulImageModel(name)) return false;
    if (name.includes("text-to-image") && !name.includes("image-to-image") && !name.includes("edit")) return false;
    return name.includes("gpt-image") || name.includes("image-edit") || name.includes("image-to-image") || name.includes("/edit") || name.includes("nano-banana") || (name.includes("seedream") && name.includes("edit"));
}

export function findPhotoBaseTarget(config: AiConfig) {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const options = channels
        .filter((channel) => !isWorkflowProtocol(channel.protocol || ""))
        .flatMap((channel) =>
            (channel.models || [])
                .filter((model) => isSoulImageModel(model) && !model.toLowerCase().includes("image-to-image"))
                .map((model) => ({ model, channelId: channel.id || "" })),
        );
    options.sort((a, b) => photoBaseRank(a.model) - photoBaseRank(b.model));
    return options[0] || null;
}

export function findProductEditTarget(config: AiConfig) {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const options = channels
        .filter((channel) => !isWorkflowProtocol(channel.protocol || ""))
        .flatMap((channel) =>
            (channel.models || []).filter(isClothingEditModel).map((model) => ({ model, channelId: channel.id || "" })),
        );
    options.sort((a, b) => productEditRank(a.model) - productEditRank(b.model));
    return options[0] || null;
}

export function resolveImageConfigForRole(
    config: AiConfig,
    role: ImageModelRole = "default",
    options?: { isEditAction?: boolean; clothingSwap?: boolean },
): { config: AiConfig; routed: boolean; reason?: string } {
    if (options?.clothingSwap) {
        if (!isSoulImageModel(config.model)) return { config, routed: false };
        const target = findClothingEditTarget(config);
        if (!target) throw new Error("换装需要已配置的图片编辑模型（例如 GPT Image 或 Nano Banana），不能提交到 Soul image-to-image");
        return {
            config: { ...config, model: target.model, imageModel: target.model, imageChannelId: target.channelId, activeChannelId: target.channelId, soulId: "", soulStrength: "" },
            routed: true,
            reason: `换装已自动切离 Soul，改用编辑模型 ${target.model}`,
        };
    }

    if (role === "photo_base") {
        if (isSoulImageModel(config.model)) return { config, routed: false };
        const target = findPhotoBaseTarget(config);
        if (!target) return { config, routed: false };
        return {
            config: { ...config, model: target.model, imageModel: target.model, imageChannelId: target.channelId, activeChannelId: target.channelId, clothingSwap: false },
            routed: true,
            reason: `商业摄影底图已按 photo_base 路由至 ${target.model}`,
        };
    }

    const mustEscapeSoul = Boolean(options?.isEditAction && isSoulImageModel(config.model));
    if (role === "product_edit" || mustEscapeSoul) {
        if (role === "product_edit" && isClothingEditModel(config.model) && config.model.toLowerCase().includes("nano-banana")) {
            return { config: { ...config, soulId: "", soulStrength: "" }, routed: false };
        }
        const target = findProductEditTarget(config);
        if (!target) {
            if (mustEscapeSoul) {
                throw new Error("换鞋、产品替换或局部编辑需要已配置的图片编辑模型（如 nano-banana-pro / nano-banana-2 / gpt-image-2），不能提交到 Soul image-to-image");
            }
            return { config, routed: false };
        }
        if (target.model === config.model && target.channelId === (config.imageChannelId || config.activeChannelId)) {
            return { config: { ...config, soulId: "", soulStrength: "" }, routed: false };
        }
        return {
            config: { ...config, model: target.model, imageModel: target.model, imageChannelId: target.channelId, activeChannelId: target.channelId, soulId: "", soulStrength: "" },
            routed: true,
            reason: mustEscapeSoul
                ? `编辑/换款任务已安全切离 Soul，自动改用 ${target.model}`
                : `产品替换/精修已按 product_edit 路由至 ${target.model}`,
        };
    }

    return { config, routed: false };
}

export function findClothingEditTarget(config: AiConfig) {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const options = channels.filter((channel) => !isWorkflowProtocol(channel.protocol || "")).flatMap((channel) =>
        (channel.models || []).filter(isClothingEditModel).map((model) => ({ model, channelId: channel.id || "" })),
    );
    options.sort((a, b) => clothingEditRank(a.model) - clothingEditRank(b.model));
    return options[0] || null;
}

export function prepareOutfitImageRequest(config: AiConfig, prompt: string) {
    if (!config.clothingSwap) return { config, prompt };
    let next: AiConfig = { ...config, clothingSwap: false };
    if (isSoulImageModel(config.model)) {
        const target = findClothingEditTarget(config);
        if (!target) throw new Error("换装需要已配置的图片编辑模型（例如 GPT Image），不能提交到 Soul image-to-image");
        next = { ...next, model: target.model, imageChannelId: target.channelId, activeChannelId: target.channelId, soulId: "", soulStrength: "" };
    }
    const text = prompt.includes("Keep the person, hair, pose, camera, scene, and lighting unchanged") ? prompt : `${prompt.trim()}\n${CLOTHING_SWAP_INSTRUCTION}`;
    return { config: next, prompt: text };
}

export function soulReferenceFields(config: AiConfig): Record<string, string | number> {
    if (config.clothingSwap || !isSoulImageModel(config.model)) return {};
    const id = (config.soulId || "").trim();
    if (!id) return {};
    const raw = config.soulStrength;
    if (raw == null) return { custom_reference_id: id, custom_reference_strength: 1 };
    const text = String(raw).trim();
    if (!text) throw new Error("Soul ID 强度必须大于 0 且不超过 1");
    const parsed = Number(text);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1) throw new Error("Soul ID 强度必须大于 0 且不超过 1");
    return { custom_reference_id: id, custom_reference_strength: parsed };
}

export function higgsfieldChannel(config: AiConfig) {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const preferred = channels.find((channel) => channel.id === config.imageChannelId && (channel.protocol === "higgsfield" || (channel.models || []).some(isSoulImageModel)));
    return preferred || channels.find((channel) => channel.protocol === "higgsfield" || (channel.models || []).some(isSoulImageModel)) || null;
}

function photoBaseRank(model: string) {
    const name = model.toLowerCase();
    if (name.includes("soul/v2")) return 0;
    if (name.includes("soul")) return 1;
    return 2;
}

function productEditRank(model: string) {
    const name = model.toLowerCase();
    if (name.includes("nano-banana-pro")) return 0;
    if (name.includes("nano-banana")) return 1;
    if (name.includes("gpt-image") && !(name.includes("text-to-image") && !name.includes("image-to-image") && !name.includes("edit"))) return 2;
    if (name.includes("image-edit") || name.includes("/edit") || name.includes("image-to-image")) return 3;
    return 4;
}

function clothingEditRank(model: string) {
    const name = model.toLowerCase();
    if (name.includes("gpt-image") && !(name.includes("text-to-image") && !name.includes("image-to-image") && !name.includes("edit"))) return 0;
    if (name.includes("gpt-image")) return 1;
    if (name.includes("image-edit") || name.includes("/edit") || name.includes("image-to-image")) return 2;
    return 3;
}
