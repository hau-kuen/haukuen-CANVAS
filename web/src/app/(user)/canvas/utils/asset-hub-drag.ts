import type { AssetHubItem, ColorLookItem, PoseItem } from "@/services/api/asset-hub";
import type { CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "./canvas-panorama";

/** 图库（或画布图库侧栏）→ 无限画布 跨窗口拖拽标准载荷 MIME */
export const ASSET_HUB_DRAG_MIME = "application/x-lan-asset-hub-items";
/** 无限画布 → 图库 跨窗口拖拽标准载荷 MIME */
export const CANVAS_ASSET_DRAG_MIME = "application/x-infinite-canvas-assets";
/** 图库 Color Look（色调资产卡）→ 无限画布 跨窗口拖拽标准载荷 MIME */
export const ASSET_HUB_COLOR_LOOK_DRAG_MIME = "application/x-lan-asset-hub-color-look";
/** 图库 Pose Reference（动作参考卡）→ 无限画布 跨窗口拖拽标准载荷 MIME */
export const ASSET_HUB_POSE_DRAG_MIME = "application/x-lan-asset-hub-pose";

export type AssetHubDragPayload = {
    items: AssetHubItem[];
    folderId?: string;
    hubUrl?: string;
};

export type AssetHubColorLookDragPayload = {
    items: ColorLookItem[];
    hubUrl?: string;
    source?: "lan-asset-hub" | "local";
};

export type AssetHubPoseDragPayload = {
    items: PoseItem[];
    hubUrl?: string;
    source?: "lan-asset-hub" | "local";
};

export type CanvasDragExportItem = {
    nodeId: string;
    storageKey: string;
    name: string;
    hubAssetId?: string;
    sha256?: string;
    prompt?: string;
    negativePrompt?: string;
    model?: string;
    provider?: string;
    projectId?: string;
    projectTitle?: string;
};

export function hasAssetHubDragPayload(dt: DataTransfer | null | undefined): boolean {
    if (!dt) return false;
    return Array.from(dt.types ?? []).includes(ASSET_HUB_DRAG_MIME);
}

export function extractAssetHubDragPayload(dt: DataTransfer | null | undefined): AssetHubDragPayload | null {
    if (!dt) return null;
    try {
        const raw = dt.getData(ASSET_HUB_DRAG_MIME);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
            source?: string;
            folderId?: string;
            hubUrl?: string;
            items?: AssetHubItem[];
        };
        if (parsed?.source !== "lan-asset-hub" || !Array.isArray(parsed.items)) return null;
        const items = parsed.items.filter((item): item is AssetHubItem => Boolean(item && typeof item.id === "string" && item.id.trim()));
        if (!items.length) return null;
        return {
            items,
            ...(typeof parsed.folderId === "string" && parsed.folderId ? { folderId: parsed.folderId } : {}),
            ...(typeof parsed.hubUrl === "string" && parsed.hubUrl ? { hubUrl: parsed.hubUrl } : {}),
        };
    } catch {
        return null;
    }
}

/** 兜底识别从团队图库拖入的 `/api/v1/assets/:id/file` 或 `/thumb` 链接 */
export function extractAssetHubIdsFromDataTransfer(dt: DataTransfer | null | undefined, configuredHubUrl: string): string[] {
    if (!dt) return [];
    const urls: string[] = [];
    const uriList = dt.getData("text/uri-list");
    if (uriList) {
        uriList
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line && !line.startsWith("#"))
            .forEach((line) => urls.push(line));
    }
    const plain = dt.getData("text/plain");
    if (plain) {
        plain
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => /^https?:\/\//i.test(line))
            .forEach((line) => urls.push(line));
    }
    if (!urls.length) return [];

    let configuredOrigin = "";
    try {
        if (configuredHubUrl) configuredOrigin = new URL(configuredHubUrl).origin;
    } catch {
        configuredOrigin = "";
    }

    const ids: string[] = [];
    const seen = new Set<string>();
    for (const raw of urls) {
        try {
            const parsed = new URL(raw);
            const match = /^\/api\/v1\/assets\/([^/]+)\/(?:file|thumb)$/i.exec(parsed.pathname);
            if (!match) continue;
            if (configuredOrigin && parsed.origin !== configuredOrigin) {
                const loopback = new Set(["127.0.0.1", "localhost"]);
                const cfg = new URL(configuredOrigin);
                const sameLoopback =
                    parsed.protocol === cfg.protocol &&
                    parsed.port === cfg.port &&
                    loopback.has(parsed.hostname.toLowerCase()) &&
                    loopback.has(cfg.hostname.toLowerCase());
                if (!sameLoopback) continue;
            }
            const id = decodeURIComponent(match[1]).trim();
            if (id && !seen.has(id)) {
                seen.add(id);
                ids.push(id);
            }
        } catch {
            // ignore invalid url
        }
    }
    return ids;
}

/** 提取画布图片节点可用于跨窗 drag-blob 的服务端文件 ID */
export function extractServerFileIdFromNode(node: CanvasNodeData): string {
    const sk = (node.metadata?.storageKey || "").trim();
    if (sk.startsWith("server:") && !sk.startsWith("server:webdav:")) {
        return sk.slice("server:".length).trim();
    }
    const content = (node.metadata?.content || "").trim();
    if (content) {
        try {
            const parsed = content.startsWith("http") ? new URL(content) : new URL(content, "http://canvas.local");
            const match = /^\/api\/files\/([^/]+)\/content$/i.exec(parsed.pathname);
            if (match && match[1]) return decodeURIComponent(match[1]).trim();
        } catch {
            // ignore
        }
    }
    return "";
}

export function canDragNodeToAssetHub(node: CanvasNodeData): boolean {
    if (!isCanvasImageNodeType(node.type) || !node.metadata?.content) return false;
    return Boolean(node.metadata?.hubAssetId || node.metadata?.hubSha256 || extractServerFileIdFromNode(node));
}

export function buildCanvasDragItemsForNodes(
    nodes: CanvasNodeData[],
    projectId: string,
    projectTitle: string,
): CanvasDragExportItem[] {
    const items: CanvasDragExportItem[] = [];
    for (const node of nodes) {
        if (!isCanvasImageNodeType(node.type) || !node.metadata?.content) continue;
        const fileId = extractServerFileIdFromNode(node);
        const hubAssetId = node.metadata?.hubAssetId;
        const sha256 = node.metadata?.hubSha256;
        if (!fileId && !hubAssetId && !sha256) continue;
        items.push({
            nodeId: node.id,
            storageKey: fileId,
            name: (node.title || node.metadata?.prompt?.slice(0, 28) || "画布图片").trim(),
            ...(hubAssetId ? { hubAssetId } : {}),
            ...(sha256 ? { sha256 } : {}),
            ...(node.metadata?.prompt ? { prompt: node.metadata.prompt } : {}),
            ...(node.metadata?.model ? { model: node.metadata.model } : {}),
            projectId,
            projectTitle,
        });
    }
    return items;
}

function attachDragBadge(dt: DataTransfer, count: number, text: string) {
    const ghost = document.createElement("div");
    ghost.style.position = "fixed";
    ghost.style.top = "-9999px";
    ghost.style.left = "-9999px";
    ghost.style.zIndex = "99999";
    ghost.style.display = "flex";
    ghost.style.alignItems = "center";
    ghost.style.gap = "8px";
    ghost.style.padding = "6px 12px 6px 8px";
    ghost.style.borderRadius = "10px";
    ghost.style.background = "rgba(24, 24, 27, 0.94)";
    ghost.style.color = "#ffffff";
    ghost.style.border = "1px solid rgba(59, 130, 246, 0.85)";
    ghost.style.boxShadow = "0 10px 25px rgba(0, 0, 0, 0.35)";
    ghost.style.fontSize = "12px";
    ghost.style.fontWeight = "600";
    ghost.style.whiteSpace = "nowrap";

    const badge = document.createElement("span");
    badge.textContent = String(count);
    badge.style.display = "inline-flex";
    badge.style.alignItems = "center";
    badge.style.justifyContent = "center";
    badge.style.minWidth = "20px";
    badge.style.height = "20px";
    badge.style.padding = "0 6px";
    badge.style.borderRadius = "999px";
    badge.style.background = "#3b82f6";
    badge.style.color = "#ffffff";
    badge.style.fontSize = "11px";

    const label = document.createElement("span");
    label.textContent = text;
    ghost.appendChild(badge);
    ghost.appendChild(label);
    document.body.appendChild(ghost);
    try {
        dt.setDragImage(ghost, 18, 18);
    } catch {
        // ignore
    }
    window.requestAnimationFrame(() => ghost.remove());
}

/** 写入画布左侧团队图库栏 → 画布的拖拽载荷 */
export function writeAssetHubSidebarDragPayload(
    dt: DataTransfer,
    items: AssetHubItem[],
    folderId?: string,
) {
    if (!items.length) return;
    dt.effectAllowed = "copy";
    dt.setData(
        ASSET_HUB_DRAG_MIME,
        JSON.stringify({
            source: "lan-asset-hub",
            version: 1,
            ...(folderId ? { folderId } : {}),
            items,
        }),
    );
    const first = items[0];
    const title = items.length > 1
        ? `拖入 ${items.length} 张图库素材`
        : first.name.length > 20
            ? `${first.name.slice(0, 20)}...`
            : first.name;
    attachDragBadge(dt, items.length, title);
}

/** 写入无限画布图片节点 → 团队图库窗口的跨窗拖拽载荷 */
export function writeCanvasNodesDragPayload(
    dt: DataTransfer,
    items: CanvasDragExportItem[],
    context: { canvasOrigin: string; dragToken: string },
) {
    if (!items.length) return;
    dt.effectAllowed = "copy";
    dt.setData(
        CANVAS_ASSET_DRAG_MIME,
        JSON.stringify({
            source: "infinite-canvas",
            version: 1,
            canvasOrigin: context.canvasOrigin.replace(/\/+$/, ""),
            dragToken: context.dragToken,
            items,
        }),
    );
    const first = items[0];
    const label = items.length > 1
        ? `拖出 ${items.length} 张画布图片到图库`
        : `拖到图库：${first.name.length > 18 ? `${first.name.slice(0, 18)}...` : first.name}`;
    attachDragBadge(dt, items.length, label);
}

export function hasAssetHubColorLookDragPayload(dt: DataTransfer | null | undefined): boolean {
    if (!dt) return false;
    return Array.from(dt.types ?? []).includes(ASSET_HUB_COLOR_LOOK_DRAG_MIME);
}

export function extractAssetHubColorLookDragPayload(dt: DataTransfer | null | undefined): AssetHubColorLookDragPayload | null {
    if (!dt) return null;
    try {
        const raw = dt.getData(ASSET_HUB_COLOR_LOOK_DRAG_MIME);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
            source?: "lan-asset-hub" | "local";
            hubUrl?: string;
            look?: ColorLookItem;
            item?: ColorLookItem;
            items?: ColorLookItem[];
        };
        const rawList = Array.isArray(parsed?.items)
            ? parsed.items
            : parsed?.look
                ? [parsed.look]
                : parsed?.item
                    ? [parsed.item]
                    : [];
        const items = rawList.filter((item): item is ColorLookItem => Boolean(item && typeof item.id === "string" && item.id.trim()));
        if (!items.length) return null;
        return {
            items,
            ...(typeof parsed.hubUrl === "string" && parsed.hubUrl ? { hubUrl: parsed.hubUrl } : {}),
            ...(parsed.source ? { source: parsed.source } : {}),
        };
    } catch {
        return null;
    }
}

export function writeAssetHubColorLookDragPayload(
    dt: DataTransfer,
    items: ColorLookItem | ColorLookItem[],
    options?: { hubUrl?: string; source?: "lan-asset-hub" | "local" },
) {
    const list = (Array.isArray(items) ? items : [items]).filter((item) => Boolean(item?.id));
    if (!list.length) return;
    dt.effectAllowed = "copy";
    dt.setData(
        ASSET_HUB_COLOR_LOOK_DRAG_MIME,
        JSON.stringify({
            source: options?.source ?? "lan-asset-hub",
            version: 1,
            ...(options?.hubUrl ? { hubUrl: options.hubUrl.replace(/\/+$/, "") } : {}),
            items: list,
        }),
    );
    if (typeof document !== "undefined") {
        const first = list[0];
        const title = list.length > 1
            ? `拖入 ${list.length} 张色调卡`
            : first.name.length > 20
                ? `${first.name.slice(0, 20)}...`
                : first.name;
        attachDragBadge(dt, list.length, title);
    }
}

export function hasAssetHubPoseDragPayload(dt: DataTransfer | null | undefined): boolean {
    if (!dt) return false;
    return Array.from(dt.types ?? []).includes(ASSET_HUB_POSE_DRAG_MIME);
}

export function extractAssetHubPoseDragPayload(dt: DataTransfer | null | undefined): AssetHubPoseDragPayload | null {
    if (!dt) return null;
    try {
        const raw = dt.getData(ASSET_HUB_POSE_DRAG_MIME);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
            source?: "lan-asset-hub" | "local";
            hubUrl?: string;
            pose?: PoseItem;
            item?: PoseItem;
            items?: PoseItem[];
        };
        const rawList = Array.isArray(parsed?.items)
            ? parsed.items
            : parsed?.pose
                ? [parsed.pose]
                : parsed?.item
                    ? [parsed.item]
                    : [];
        const items = rawList.filter((item): item is PoseItem => Boolean(item && typeof item.id === "string" && item.id.trim()));
        if (!items.length) return null;
        return {
            items,
            ...(typeof parsed.hubUrl === "string" && parsed.hubUrl ? { hubUrl: parsed.hubUrl.replace(/\/+$/, "") } : {}),
            ...(parsed.source ? { source: parsed.source } : {}),
        };
    } catch {
        return null;
    }
}

export function writeAssetHubPoseDragPayload(
    dt: DataTransfer,
    items: PoseItem | PoseItem[],
    options?: { hubUrl?: string; source?: "lan-asset-hub" | "local" },
) {
    const list = (Array.isArray(items) ? items : [items]).filter((item) => Boolean(item?.id));
    if (!list.length) return;
    dt.effectAllowed = "copy";
    dt.setData(
        ASSET_HUB_POSE_DRAG_MIME,
        JSON.stringify({
            source: options?.source ?? "lan-asset-hub",
            version: 1,
            ...(options?.hubUrl ? { hubUrl: options.hubUrl.replace(/\/+$/, "") } : {}),
            items: list,
        }),
    );
    if (typeof document !== "undefined") {
        const first = list[0];
        const title = list.length > 1
            ? `拖入 ${list.length} 张动作卡`
            : first.name.length > 20
                ? `${first.name.slice(0, 20)}...`
                : first.name;
        attachDragBadge(dt, list.length, title);
    }
}
