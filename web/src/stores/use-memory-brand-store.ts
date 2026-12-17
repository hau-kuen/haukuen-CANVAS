"use client";

import localforage from "localforage";
import { nanoid } from "nanoid";
import { create } from "zustand";

import {
    deleteBrandKit as apiDeleteBrandKit,
    deleteUserMemory as apiDeleteUserMemory,
    fetchBrandKits,
    fetchUserMemories,
    parseBrandPalette,
    saveBrandKit as apiSaveBrandKit,
    saveUserMemory as apiSaveUserMemory,
    type BrandKit,
    type UserMemory,
    type UserMemoryCategory,
} from "@/services/api/user-memory";
import { useUserStore } from "@/stores/use-user-store";

type MemoryBrandStore = {
    memories: UserMemory[];
    brandKits: BrandKit[];
    isLoading: boolean;
    loadAll: () => Promise<void>;
    saveMemory: (input: Partial<UserMemory> & { content: string }) => Promise<UserMemory>;
    toggleMemory: (id: string, enabled: boolean) => Promise<void>;
    deleteMemory: (id: string) => Promise<void>;
    saveBrandKit: (input: Partial<BrandKit> & { name: string }) => Promise<BrandKit>;
    deleteBrandKit: (id: string) => Promise<void>;
};

const localStore = localforage.createInstance({ name: "infinite-canvas", storeName: "memory_brand" });
const LOCAL_MEMORIES_KEY = "user_memories";
const LOCAL_BRAND_KITS_KEY = "brand_kits";

let loadedKey = "";
let loadingPromise: Promise<void> | null = null;

export function invalidateMemoryBrandCache() {
    loadedKey = "";
}

function normalizeCategory(raw?: string): UserMemoryCategory {
    if (raw === "style" || raw === "avoid" || raw === "workflow") return raw;
    return "preference";
}

async function readLocal<T>(key: string): Promise<T[]> {
    const items = await localStore.getItem<T[]>(key);
    return Array.isArray(items) ? items : [];
}

export const useMemoryBrandStore = create<MemoryBrandStore>((set, get) => ({
    memories: [],
    brandKits: [],
    isLoading: false,
    loadAll: async () => {
        const token = useUserStore.getState().token;
        const key = token || "local";
        if (loadedKey === key) return;
        if (loadingPromise) await loadingPromise;
        if (loadedKey === key) return;
        set({ isLoading: true });
        loadingPromise = Promise.all([
            token ? fetchUserMemories(token).catch(() => readLocal<UserMemory>(LOCAL_MEMORIES_KEY)) : readLocal<UserMemory>(LOCAL_MEMORIES_KEY),
            token ? fetchBrandKits(token).catch(() => readLocal<BrandKit>(LOCAL_BRAND_KITS_KEY)) : readLocal<BrandKit>(LOCAL_BRAND_KITS_KEY),
        ])
            .then(([memories, brandKits]) => {
                loadedKey = key;
                set({ memories, brandKits });
            })
            .finally(() => {
                loadingPromise = null;
                set({ isLoading: false });
            });
        return loadingPromise;
    },
    saveMemory: async (input) => {
        const content = input.content.trim();
        if (!content) throw new Error("记忆内容不能为空");
        const title = (input.title || "").trim() || (content.length > 24 ? `${content.slice(0, 24)}…` : content);
        const category = normalizeCategory(input.category);
        const enabled = input.enabled ?? true;
        const token = useUserStore.getState().token;
        const now = new Date().toISOString();
        const existing = input.id ? get().memories.find((item) => item.id === input.id) : undefined;

        const saved = token
            ? await apiSaveUserMemory(token, { id: input.id, category, title, content, enabled })
            : {
                id: existing?.id || `local-mem-${nanoid()}`,
                ownerUserId: "",
                category,
                title,
                content,
                enabled,
                createdAt: existing?.createdAt || now,
                updatedAt: now,
            };

        const memories = [saved, ...get().memories.filter((item) => item.id !== saved.id)];
        if (!token) await localStore.setItem(LOCAL_MEMORIES_KEY, memories);
        set({ memories });
        return saved;
    },
    toggleMemory: async (id, enabled) => {
        const existing = get().memories.find((item) => item.id === id);
        if (!existing) return;
        await get().saveMemory({ ...existing, enabled });
    },
    deleteMemory: async (id) => {
        const token = useUserStore.getState().token;
        if (token) await apiDeleteUserMemory(token, id);
        const memories = get().memories.filter((item) => item.id !== id);
        if (!token) await localStore.setItem(LOCAL_MEMORIES_KEY, memories);
        set({ memories });
    },
    saveBrandKit: async (input) => {
        const name = input.name.trim();
        if (!name) throw new Error("请输入品牌名称");
        const paletteJson = JSON.stringify(parseBrandPalette(input.paletteJson));
        const token = useUserStore.getState().token;
        const now = new Date().toISOString();
        const existing = input.id ? get().brandKits.find((item) => item.id === input.id) : undefined;
        const isDefault = Boolean(input.isDefault);

        const saved = token
            ? await apiSaveBrandKit(token, {
                id: input.id,
                name,
                summary: (input.summary || "").trim(),
                paletteJson,
                tone: (input.tone || "").trim(),
                forbidden: (input.forbidden || "").trim(),
                logoNotes: (input.logoNotes || "").trim(),
                isDefault,
            })
            : {
                id: existing?.id || `local-brand-${nanoid()}`,
                ownerUserId: "",
                name,
                summary: (input.summary || "").trim(),
                paletteJson,
                tone: (input.tone || "").trim(),
                forbidden: (input.forbidden || "").trim(),
                logoNotes: (input.logoNotes || "").trim(),
                isDefault,
                createdAt: existing?.createdAt || now,
                updatedAt: now,
            };

        const others = get().brandKits
            .filter((item) => item.id !== saved.id)
            .map((item) => (saved.isDefault ? { ...item, isDefault: false } : item));
        const brandKits = [saved, ...others].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
        if (!token) await localStore.setItem(LOCAL_BRAND_KITS_KEY, brandKits);
        set({ brandKits });
        return saved;
    },
    deleteBrandKit: async (id) => {
        const token = useUserStore.getState().token;
        if (token) await apiDeleteBrandKit(token, id);
        const brandKits = get().brandKits.filter((item) => item.id !== id);
        if (!token) await localStore.setItem(LOCAL_BRAND_KITS_KEY, brandKits);
        set({ brandKits });
    },
}));
