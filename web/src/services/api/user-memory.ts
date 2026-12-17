import { apiDelete, apiGet, apiPost } from "@/services/api/request";

export type UserMemoryCategory = "preference" | "style" | "avoid" | "workflow";

export type UserMemory = {
    id: string;
    ownerUserId: string;
    category: UserMemoryCategory;
    title: string;
    content: string;
    enabled: boolean;
    createdAt: string;
    updatedAt: string;
};

export type BrandKit = {
    id: string;
    ownerUserId: string;
    name: string;
    summary: string;
    paletteJson: string;
    tone: string;
    forbidden: string;
    logoNotes: string;
    isDefault: boolean;
    createdAt: string;
    updatedAt: string;
};

export function fetchUserMemories(token: string) {
    return apiGet<UserMemory[]>("/api/v1/user-memories", undefined, token);
}

export function saveUserMemory(token: string, item: Partial<UserMemory>) {
    return apiPost<UserMemory>("/api/v1/user-memories", item, token);
}

export function deleteUserMemory(token: string, id: string) {
    return apiDelete<boolean>(`/api/v1/user-memories/${encodeURIComponent(id)}`, token);
}

export function fetchBrandKits(token: string) {
    return apiGet<BrandKit[]>("/api/v1/brand-kits", undefined, token);
}

export function saveBrandKit(token: string, item: Partial<BrandKit>) {
    return apiPost<BrandKit>("/api/v1/brand-kits", item, token);
}

export function deleteBrandKit(token: string, id: string) {
    return apiDelete<boolean>(`/api/v1/brand-kits/${encodeURIComponent(id)}`, token);
}

export function parseBrandPalette(paletteJson: string | undefined): string[] {
    if (!paletteJson) return [];
    try {
        const parsed = JSON.parse(paletteJson);
        if (Array.isArray(parsed)) {
            return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
        }
    } catch {
        // Fallback to comma-separated string
    }
    return paletteJson
        .split(/[,，;\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12);
}

export function formatBrandKitAsMarkdown(kit: BrandKit): string {
    const palette = parseBrandPalette(kit.paletteJson);
    const lines = [
        `# 品牌资产包：${kit.name}`,
        ...(kit.summary ? [`- **品牌视觉基调**：${kit.summary}`] : []),
        ...(palette.length ? [`- **核心色板**：${palette.join(" / ")}`] : []),
        ...(kit.tone ? [`- **光影与镜头偏好**：${kit.tone}`] : []),
        ...(kit.logoNotes ? [`- **Logo 与版式留白**：${kit.logoNotes}`] : []),
        ...(kit.forbidden ? [`- **红线禁区（严禁触犯）**：${kit.forbidden}`] : []),
    ];
    return lines.join("\n");
}
