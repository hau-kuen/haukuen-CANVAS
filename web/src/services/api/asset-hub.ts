import { apiDelete, apiGet, apiPatch, apiPost, apiPut, compactApiParams } from "@/services/api/request";
import type {
    ColorLookItem,
    ColorLookLutSource,
    ColorLookPaletteEntry,
    ColorLookPaletteRole,
} from "@/lib/color-look/cube-lut";
import type {
    PoseCameraAngle,
    PoseCategory,
    PoseFocusTarget,
    PoseFraming,
    PoseItem,
} from "@/lib/pose/pose-reference";
import { useUserStore } from "@/stores/use-user-store";

export type { ColorLookItem, ColorLookLutSource, ColorLookPaletteEntry, ColorLookPaletteRole };
export type { PoseCameraAngle, PoseCategory, PoseFocusTarget, PoseFraming, PoseItem };

export type AssetHubStatus = {
    enabled: boolean;
    online: boolean;
    publicUrl: string;
    libraryName: string;
    dragToken: string;
    user?: {
        id: string;
        username: string;
        displayName: string;
        role?: string;
    } | null;
    error?: string;
};

export type AssetHubFolderNode = {
    id: string;
    parentId: string | null;
    name: string;
    description?: string;
    sortOrder?: number;
    assetCount?: number;
    children?: AssetHubFolderNode[];
};

export type AssetHubFoldersResponse = {
    tree: AssetHubFolderNode[];
    flat: AssetHubFolderNode[];
};

export type AssetHubTagItem = {
    id: string;
    name: string;
    groupName?: string | null;
    color?: string | null;
    assetCount?: number;
};

export type AssetHubItem = {
    id: string;
    sha256: string;
    name: string;
    ext: string;
    mime: string;
    bytes: number;
    width: number | null;
    height: number | null;
    aspectRatio: number | null;
    rating: number;
    annotation: string;
    sourceUrl: string;
    sourceType: "manual" | "eagle_import" | "canvas_auto" | "canvas_saved";
    ownerName: string;
    aiPrompt: string;
    aiNegativePrompt: string;
    aiModel: string;
    aiProvider: string;
    sourceProjectId: string;
    sourceProjectTitle: string;
    sourceNodeId: string;
    thumbStatus: "pending" | "ready" | "failed";
    createdAt: string;
    updatedAt: string;
    folderIds?: string[];
    tags?: string[];
    thumbProxyUrl?: string;
    fileProxyUrl?: string;
};

export type AssetHubListResponse = {
    items: AssetHubItem[];
    nextCursor: string | null;
    hasMore: boolean;
};

export type AssetHubImportResult = {
    url: string;
    storageKey: string;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
    asset: AssetHubItem;
};

export type AssetHubInboxRecord = {
    id: string;
    targetProjectId: string;
    assetIds: string[];
    assets: AssetHubItem[];
    senderName: string;
    groupTitle: string;
    createdAt: string;
};

const DEFAULT_STATUS: AssetHubStatus = {
    enabled: false,
    online: false,
    publicUrl: "",
    libraryName: "",
    dragToken: "",
};

let cachedStatus: AssetHubStatus = DEFAULT_STATUS;
let cachedAt = 0;
let cachedToken = "";
let inflightStatus: Promise<AssetHubStatus> | null = null;
const statusListeners = new Set<() => void>();

function notifyStatusChange() {
    statusListeners.forEach((listener) => listener());
}

export function subscribeAssetHubStatus(listener: () => void) {
    statusListeners.add(listener);
    return () => {
        statusListeners.delete(listener);
    };
}

export function getCachedAssetHubStatus(): AssetHubStatus {
    return cachedStatus;
}

export async function fetchAssetHubStatus(token: string): Promise<AssetHubStatus> {
    const res = await apiGet<AssetHubStatus>("/api/v1/asset-hub/status", undefined, token);
    cachedStatus = res ?? DEFAULT_STATUS;
    cachedAt = Date.now();
    cachedToken = token;
    notifyStatusChange();
    return cachedStatus;
}

export async function ensureAssetHubStatus(token: string, force = false): Promise<AssetHubStatus> {
    if (!token) {
        if (cachedStatus.enabled || cachedStatus.online) {
            cachedStatus = DEFAULT_STATUS;
            cachedToken = "";
            notifyStatusChange();
        }
        return cachedStatus;
    }
    if (!force && cachedToken === token && Date.now() - cachedAt < 15_000) {
        return cachedStatus;
    }
    if (!force && inflightStatus && cachedToken === token) {
        return inflightStatus;
    }
    cachedToken = token;
    inflightStatus = fetchAssetHubStatus(token)
        .catch(() => cachedStatus)
        .finally(() => {
            inflightStatus = null;
        });
    return inflightStatus;
}

export async function fetchAssetHubFolders(token: string): Promise<AssetHubFoldersResponse> {
    return apiGet<AssetHubFoldersResponse>("/api/v1/asset-hub/folders", undefined, token);
}

export async function fetchAssetHubTags(token: string): Promise<{ items: AssetHubTagItem[] }> {
    return apiGet<{ items: AssetHubTagItem[] }>("/api/v1/asset-hub/tags", undefined, token);
}

export async function fetchAssetHubAssets(
    token: string,
    query: {
        keyword?: string;
        folderId?: string;
        includeSubfolders?: boolean;
        tag?: string;
        sourceType?: "manual" | "eagle_import" | "canvas_auto" | "canvas_saved";
        limit?: number;
        cursor?: string;
    } = {},
): Promise<AssetHubListResponse> {
    return apiGet<AssetHubListResponse>(
        "/api/v1/asset-hub/assets",
        compactApiParams({
            keyword: query.keyword?.trim() || undefined,
            folderId: query.folderId || undefined,
            includeSubfolders: query.folderId && query.includeSubfolders ? "1" : undefined,
            tag: query.tag || undefined,
            sourceType: query.sourceType || undefined,
            limit: query.limit ?? 30,
            cursor: query.cursor || undefined,
        }),
        token,
    );
}

export async function importAssetFromHub(
    token: string,
    payload: { assetId: string; projectId?: string; projectTitle?: string },
): Promise<AssetHubImportResult> {
    return apiPost<AssetHubImportResult>("/api/v1/asset-hub/assets/import", payload, token);
}

export async function saveAssetToHub(
    token: string,
    payload: {
        hubAssetId?: string;
        storageKey?: string;
        imageUrl?: string;
        dataUrl?: string;
        name?: string;
        folderIds?: string[];
        tags?: string[];
        annotation?: string;
        prompt?: string;
        negativePrompt?: string;
        model?: string;
        provider?: string;
        projectId?: string;
        projectTitle?: string;
        nodeId?: string;
    },
): Promise<{ asset: AssetHubItem; deduplicated: boolean }> {
    return apiPost<{ asset: AssetHubItem; deduplicated: boolean }>("/api/v1/asset-hub/save", payload, token);
}

export async function autoSyncImageToHub(
    token: string,
    payload: {
        imageUrls?: string[];
        imageUrl?: string;
        storageKey?: string;
        name?: string;
        prompt?: string;
        negativePrompt?: string;
        model?: string;
        provider?: string;
        projectId?: string;
        projectTitle?: string;
        nodeId?: string;
    },
): Promise<{ accepted: boolean }> {
    return apiPost<{ accepted: boolean }>("/api/v1/asset-hub/auto-sync", payload, token);
}

export async function registerCanvasProjectToHub(
    token: string,
    projectId: string,
    payload: { title: string; nodeCount: number; imageCount: number },
): Promise<unknown> {
    return apiPost(`/api/v1/asset-hub/projects/${encodeURIComponent(projectId)}/register`, payload, token);
}

export async function fetchAssetHubInbox(
    token: string,
    projectId: string,
    includeActive = true,
): Promise<{ items: AssetHubInboxRecord[] }> {
    return apiGet<{ items: AssetHubInboxRecord[] }>(
        "/api/v1/asset-hub/inbox",
        { projectId, includeActive: includeActive ? "1" : "0" },
        token,
    );
}

export async function ackAssetHubInbox(
    token: string,
    pushId: string,
): Promise<{ ok: boolean; consumed: boolean }> {
    return apiPost<{ ok: boolean; consumed: boolean }>(
        `/api/v1/asset-hub/inbox/${encodeURIComponent(pushId)}/ack`,
        {},
        token,
    );
}

export type ColorLookQuery = {
    keyword?: string;
    category?: string;
    sourceAssetId?: string;
};

export type ExtractColorLookInput = {
    assetId?: string;
    dataUrl?: string;
    name?: string;
    category?: string;
    lutSize?: number;
};

export type ExtractColorLookResult = {
    look?: ColorLookItem;
    item?: ColorLookItem;
    colorLook?: ColorLookItem;
    palette?: ColorLookPaletteEntry[];
    cubeText?: string;
    promptFragment?: string;
    recommendedLighting?: string;
    lightingKeywords?: string;
};

export type CreateColorLookInput = {
    name: string;
    category?: string;
    description?: string;
    sourceAssetId?: string | null;
    sourceAssetName?: string;
    palette?: ColorLookPaletteEntry[];
    promptFragment?: string;
    recommendedLighting?: string;
    lightingKeywords?: string;
    lutSize?: number;
    lutSource?: ColorLookLutSource;
    cubeText?: string;
    defaultIntensity?: number;
    defaultSkinProtection?: number;
    defaultSubjectProtection?: number;
    tags?: string[];
};

export type UpdateColorLookInput = Partial<Omit<CreateColorLookInput, "cubeText">>;

function resolveAuthToken(token?: string): string {
    return token ?? useUserStore.getState().token;
}

function unwrapColorLookItem(data: { look?: ColorLookItem; item?: ColorLookItem; colorLook?: ColorLookItem } | ColorLookItem): ColorLookItem {
    if (data && typeof data === "object") {
        if ("look" in data && data.look) return data.look;
        if ("item" in data && data.item) return data.item;
        if ("colorLook" in data && data.colorLook) return data.colorLook;
    }
    return data as ColorLookItem;
}

export function assetHubColorLookLutUrl(id: string): string {
    return `/api/v1/asset-hub/color-looks/${encodeURIComponent(id)}/lut`;
}

export async function fetchAssetHubColorLooks(
    query: ColorLookQuery = {},
    signal?: AbortSignal,
    token?: string,
): Promise<ColorLookItem[]> {
    const authToken = resolveAuthToken(token);
    const data = await apiGet<{ items?: ColorLookItem[] } | ColorLookItem[]>(
        "/api/v1/asset-hub/color-looks",
        compactApiParams({
            keyword: query.keyword?.trim() || undefined,
            category: query.category?.trim() || undefined,
            sourceAssetId: query.sourceAssetId?.trim() || undefined,
        }),
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return Array.isArray(data) ? data : (data?.items ?? []);
}

export async function fetchAssetHubColorLook(
    id: string,
    signal?: AbortSignal,
    token?: string,
): Promise<ColorLookItem> {
    const authToken = resolveAuthToken(token);
    const data = await apiGet<{ look?: ColorLookItem; item?: ColorLookItem; colorLook?: ColorLookItem } | ColorLookItem>(
        `/api/v1/asset-hub/color-looks/${encodeURIComponent(id)}`,
        undefined,
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return unwrapColorLookItem(data);
}

export async function fetchAssetHubColorLookLut(
    id: string,
    signal?: AbortSignal,
    token?: string,
): Promise<string> {
    const authToken = resolveAuthToken(token);
    const res = await fetch(assetHubColorLookLutUrl(id), {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        signal,
    });
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = "";
        try {
            const parsed = JSON.parse(text) as { error?: string; msg?: string };
            msg = parsed?.msg || parsed?.error || "";
        } catch {
            msg = text;
        }
        throw new Error(msg || "无法下载色调 LUT 文件");
    }
    return res.text();
}

export async function extractAssetHubColorLook(
    input: ExtractColorLookInput,
    signal?: AbortSignal,
    token?: string,
): Promise<ExtractColorLookResult> {
    const authToken = resolveAuthToken(token);
    const res = await apiPost<ExtractColorLookResult>("/api/v1/asset-hub/color-looks/extract", input, authToken);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return res;
}

export async function createAssetHubColorLook(
    input: CreateColorLookInput,
    signal?: AbortSignal,
    token?: string,
): Promise<ColorLookItem> {
    const authToken = resolveAuthToken(token);
    const data = await apiPost<{ look?: ColorLookItem; item?: ColorLookItem; colorLook?: ColorLookItem } | ColorLookItem>(
        "/api/v1/asset-hub/color-looks",
        input,
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return unwrapColorLookItem(data);
}

export async function updateAssetHubColorLook(
    id: string,
    patch: UpdateColorLookInput,
    signal?: AbortSignal,
    token?: string,
): Promise<ColorLookItem> {
    const authToken = resolveAuthToken(token);
    const data = await apiPatch<{ look?: ColorLookItem; item?: ColorLookItem; colorLook?: ColorLookItem } | ColorLookItem>(
        `/api/v1/asset-hub/color-looks/${encodeURIComponent(id)}`,
        patch,
        authToken,
        signal,
    );
    return unwrapColorLookItem(data);
}

export async function replaceAssetHubColorLookLut(
    id: string,
    input: string | { cubeText: string; lutSource?: ColorLookLutSource; lutSize?: number },
    signal?: AbortSignal,
    token?: string,
): Promise<ColorLookItem | { ok: true; lutSha256?: string; lutSize?: number; look?: ColorLookItem; item?: ColorLookItem }> {
    const authToken = resolveAuthToken(token);
    const isRawText = typeof input === "string";
    const data = await apiPut<{ look?: ColorLookItem; item?: ColorLookItem; ok?: true; lutSha256?: string; lutSize?: number }>(
        assetHubColorLookLutUrl(id),
        input,
        authToken,
        isRawText ? "text/plain; charset=utf-8" : "application/json",
        signal,
    );
    if (data && "look" in data && data.look) return data.look;
    if (data && "item" in data && data.item) return data.item;
    return data as ColorLookItem | { ok: true; lutSha256?: string; lutSize?: number; look?: ColorLookItem; item?: ColorLookItem };
}

export async function deleteAssetHubColorLook(
    id: string,
    signal?: AbortSignal,
    token?: string,
): Promise<{ ok: true }> {
    const authToken = resolveAuthToken(token);
    return apiDelete<{ ok: true }>(`/api/v1/asset-hub/color-looks/${encodeURIComponent(id)}`, authToken, signal);
}

export type PoseQuery = {
    keyword?: string;
    framing?: PoseFraming;
    poseCategory?: PoseCategory;
    cameraAngle?: PoseCameraAngle;
    focusTarget?: PoseFocusTarget;
    assetId?: string;
    limit?: number;
};

export type UpsertPoseInput = {
    assetId?: string;
    assetSha256?: string;
    name?: string;
    framing?: PoseFraming;
    poseCategory?: PoseCategory;
    cameraAngle?: PoseCameraAngle;
    focusTarget?: PoseFocusTarget;
    posePrompt?: string;
    notes?: string;
    tags?: string[];
    width?: number | null;
    height?: number | null;
};

export type UpdatePoseInput = Partial<UpsertPoseInput>;

function unwrapPoseItem(data: { pose?: PoseItem; item?: PoseItem } | PoseItem): PoseItem {
    if (data && typeof data === "object") {
        if ("pose" in data && data.pose) return data.pose;
        if ("item" in data && data.item) return data.item;
    }
    return data as PoseItem;
}

export function assetHubPoseThumbUrl(pose: Pick<PoseItem, "assetId" | "thumbProxyUrl">): string {
    if (pose.thumbProxyUrl) return pose.thumbProxyUrl;
    if (pose.assetId) return `/api/asset-hub/assets/${encodeURIComponent(pose.assetId)}/thumb`;
    return "";
}

export async function fetchAssetHubPoses(
    query: PoseQuery = {},
    signal?: AbortSignal,
    token?: string,
): Promise<PoseItem[]> {
    const authToken = resolveAuthToken(token);
    const data = await apiGet<{ items?: PoseItem[] } | PoseItem[]>(
        "/api/v1/asset-hub/poses",
        compactApiParams({
            keyword: query.keyword?.trim() || undefined,
            framing: query.framing || undefined,
            poseCategory: query.poseCategory || undefined,
            cameraAngle: query.cameraAngle || undefined,
            focusTarget: query.focusTarget || undefined,
            assetId: query.assetId?.trim() || undefined,
            limit: query.limit,
        }),
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return Array.isArray(data) ? data : (data?.items ?? []);
}

export async function fetchAssetHubPose(
    id: string,
    signal?: AbortSignal,
    token?: string,
): Promise<PoseItem> {
    const authToken = resolveAuthToken(token);
    const data = await apiGet<{ pose?: PoseItem; item?: PoseItem } | PoseItem>(
        `/api/v1/asset-hub/poses/${encodeURIComponent(id)}`,
        undefined,
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return unwrapPoseItem(data);
}

export async function upsertAssetHubPose(
    input: UpsertPoseInput,
    signal?: AbortSignal,
    token?: string,
): Promise<PoseItem> {
    const authToken = resolveAuthToken(token);
    const data = await apiPost<{ pose?: PoseItem; item?: PoseItem } | PoseItem>(
        "/api/v1/asset-hub/poses",
        input,
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return unwrapPoseItem(data);
}

export async function batchUpsertAssetHubPoses(
    items: UpsertPoseInput[],
    signal?: AbortSignal,
    token?: string,
): Promise<PoseItem[]> {
    const authToken = resolveAuthToken(token);
    const data = await apiPost<{ items?: PoseItem[] } | PoseItem[]>(
        "/api/v1/asset-hub/poses/batch",
        { items },
        authToken,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return Array.isArray(data) ? data : (data?.items ?? []);
}

export async function updateAssetHubPose(
    id: string,
    patch: UpdatePoseInput,
    signal?: AbortSignal,
    token?: string,
): Promise<PoseItem> {
    const authToken = resolveAuthToken(token);
    const data = await apiPatch<{ pose?: PoseItem; item?: PoseItem } | PoseItem>(
        `/api/v1/asset-hub/poses/${encodeURIComponent(id)}`,
        patch,
        authToken,
        signal,
    );
    return unwrapPoseItem(data);
}

export async function deleteAssetHubPose(
    id: string,
    signal?: AbortSignal,
    token?: string,
): Promise<{ ok: true }> {
    const authToken = resolveAuthToken(token);
    return apiDelete<{ ok: true }>(`/api/v1/asset-hub/poses/${encodeURIComponent(id)}`, authToken, signal);
}
