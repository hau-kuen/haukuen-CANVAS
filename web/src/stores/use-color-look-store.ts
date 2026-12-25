"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { parseCubeLut, type ColorLookItem, type ParsedCubeLut } from "@/lib/color-look/cube-lut";
import { localForageStorage } from "@/lib/localforage-storage";
import { fetchAssetHubColorLookLut } from "@/services/api/asset-hub";

export type CachedCubeLut = {
    cubeText: string;
    parsed: ParsedCubeLut;
};

type ColorLookStore = {
    localLooks: ColorLookItem[];
    localCubeTexts: Record<string, string>;
    addLocalLook: (item: ColorLookItem, cubeText?: string) => ColorLookItem;
    updateLocalLook: (id: string, patch: Partial<ColorLookItem>, cubeText?: string) => void;
    removeLocalLook: (id: string) => void;
    setLocalCubeText: (lookId: string, cubeText: string) => void;
    clearLutCache: (lookId?: string) => void;
    loadCubeLutForLook: (
        lookId: string,
        source: "hub" | "local",
        inlineCubeText?: string,
        signal?: AbortSignal,
        token?: string,
    ) => Promise<CachedCubeLut>;
};

const parsedLutCache = new Map<string, CachedCubeLut>();
const inflightLutRequests = new Map<string, Promise<CachedCubeLut>>();

function cacheKey(source: "hub" | "local", lookId: string): string {
    return `${source}:${lookId}`;
}

export function getCachedColorLookLut(lookId: string, source?: "hub" | "local"): CachedCubeLut | undefined {
    if (source) return parsedLutCache.get(cacheKey(source, lookId));
    return parsedLutCache.get(cacheKey("hub", lookId)) ?? parsedLutCache.get(cacheKey("local", lookId));
}

export function clearColorLookLutCache(lookId?: string): void {
    if (!lookId) {
        parsedLutCache.clear();
        return;
    }
    parsedLutCache.delete(cacheKey("hub", lookId));
    parsedLutCache.delete(cacheKey("local", lookId));
}

export async function loadCubeLutForLook(
    lookId: string,
    source: "hub" | "local",
    inlineCubeText?: string,
    signal?: AbortSignal,
    token?: string,
): Promise<CachedCubeLut> {
    const id = lookId.trim();
    if (!id) {
        throw new Error("缺少 Color Look ID");
    }

    const key = cacheKey(source, id);
    if (inlineCubeText && inlineCubeText.trim()) {
        const existing = parsedLutCache.get(key);
        if (existing && existing.cubeText === inlineCubeText) {
            return existing;
        }
        const entry: CachedCubeLut = {
            cubeText: inlineCubeText,
            parsed: parseCubeLut(inlineCubeText),
        };
        parsedLutCache.set(key, entry);
        return entry;
    }

    const cached = parsedLutCache.get(key);
    if (cached) return cached;

    if (source === "local") {
        const storedText = useColorLookStore.getState().localCubeTexts[id];
        if (!storedText || !storedText.trim()) {
            throw new Error(`本地色调卡 ${id} 缺少 .cube LUT 数据`);
        }
        const entry: CachedCubeLut = {
            cubeText: storedText,
            parsed: parseCubeLut(storedText),
        };
        parsedLutCache.set(key, entry);
        return entry;
    }

    const pending = inflightLutRequests.get(key);
    if (pending && !signal) return pending;

    const task = fetchAssetHubColorLookLut(id, signal, token)
        .then((cubeText) => {
            const entry: CachedCubeLut = {
                cubeText,
                parsed: parseCubeLut(cubeText),
            };
            parsedLutCache.set(key, entry);
            return entry;
        })
        .finally(() => {
            if (inflightLutRequests.get(key) === task) {
                inflightLutRequests.delete(key);
            }
        });

    if (!signal) {
        inflightLutRequests.set(key, task);
    }
    return task;
}

export const useColorLookStore = create<ColorLookStore>()(
    persist(
        (set) => ({
            localLooks: [],
            localCubeTexts: {},
            addLocalLook: (item, cubeText) => {
                const now = new Date().toISOString();
                const normalized: ColorLookItem = {
                    ...item,
                    createdAt: item.createdAt || now,
                    updatedAt: item.updatedAt || now,
                };
                if (cubeText && cubeText.trim()) {
                    const parsed = parseCubeLut(cubeText);
                    parsedLutCache.set(cacheKey("local", normalized.id), { cubeText, parsed });
                }
                set((state) => ({
                    localLooks: [normalized, ...state.localLooks.filter((it) => it.id !== normalized.id)],
                    ...(cubeText && cubeText.trim()
                        ? { localCubeTexts: { ...state.localCubeTexts, [normalized.id]: cubeText } }
                        : {}),
                }));
                return normalized;
            },
            updateLocalLook: (id, patch, cubeText) => {
                if (cubeText && cubeText.trim()) {
                    const parsed = parseCubeLut(cubeText);
                    parsedLutCache.set(cacheKey("local", id), { cubeText, parsed });
                }
                set((state) => ({
                    localLooks: state.localLooks.map((item) =>
                        item.id === id ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item,
                    ),
                    ...(cubeText && cubeText.trim()
                        ? { localCubeTexts: { ...state.localCubeTexts, [id]: cubeText } }
                        : {}),
                }));
            },
            removeLocalLook: (id) => {
                clearColorLookLutCache(id);
                set((state) => {
                    const nextTexts = { ...state.localCubeTexts };
                    delete nextTexts[id];
                    return {
                        localLooks: state.localLooks.filter((item) => item.id !== id),
                        localCubeTexts: nextTexts,
                    };
                });
            },
            setLocalCubeText: (lookId, cubeText) => {
                const parsed = parseCubeLut(cubeText);
                parsedLutCache.set(cacheKey("local", lookId), { cubeText, parsed });
                set((state) => ({
                    localCubeTexts: { ...state.localCubeTexts, [lookId]: cubeText },
                }));
            },
            clearLutCache: clearColorLookLutCache,
            loadCubeLutForLook,
        }),
        {
            name: "infinite-canvas:color_looks_v1",
            storage: createJSONStorage(() => localForageStorage),
            partialize: (state) => ({
                localLooks: state.localLooks,
                localCubeTexts: state.localCubeTexts,
            }),
        },
    ),
);
