import { apiGet, apiPost, compactApiParams } from "@/services/api/request";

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
