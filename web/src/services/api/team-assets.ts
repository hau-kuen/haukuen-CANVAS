import { apiDelete, apiGet, apiPatch, apiPost, apiPostForm, compactApiParams, type ApiParams } from "@/services/api/request";

export type TeamAssetScope = "global" | "project";
export type TeamAssetBucket =
    | "brand_kv"
    | "product_base"
    | "models_id"
    | "lighting_sets"
    | "raw_gen"
    | "selected"
    | "final_delivery";
export type TeamAssetQCStatus = "raw" | "structure_ok" | "needs_retouch" | "light_master" | "client_approved";

export type TeamAsset = {
    id: string;
    scope: TeamAssetScope;
    bucket: TeamAssetBucket;
    projectName: string;
    title: string;
    sourceType: "upload" | "canvas_gen" | "eagle_ref" | "eagle_copy";
    eagleItemId: string;
    eagleFolder: string;
    storageMode: "managed" | "external_readonly";
    filePath: string;
    thumbPath: string;
    sha256: string;
    mimeType: string;
    width: number;
    height: number;
    sizeBytes: number;
    tags: string[];
    qcStatus: TeamAssetQCStatus;
    featured: boolean;
    annotation: string;
    prompt: string;
    modelName: string;
    parentAssetIds: string[];
    lineageExtra: string;
    ownerUserId: string;
    ownerName: string;
    createdAt: string;
    updatedAt: string;
    fileUrl: string;
    thumbUrl: string;
};

export type TeamAssetFacet = {
    name: string;
    count: number;
};

export type TeamAssetListResponse = {
    items: TeamAsset[];
    total: number;
    topTags: TeamAssetFacet[];
    buckets: TeamAssetFacet[];
    projects: string[];
    folders: string[];
    assetRoot: string;
};

export type TeamAssetStats = {
    totalAssets: number;
    featuredCount: number;
    eagleRefCount: number;
    managedBytes: number;
    assetRoot: string;
    byBucket: Record<string, number>;
};

export type TeamAssetQuery = {
    keyword?: string;
    scope?: string;
    bucket?: string;
    projectName?: string;
    qcStatus?: string;
    sourceType?: string;
    eagleFolder?: string;
    tag?: string[];
    featured?: boolean;
    includeRaw?: boolean;
    page?: number;
    pageSize?: number;
};

export type EagleFolderInfo = {
    id: string;
    name: string;
    fullPath: string;
    itemCount: number;
    taggedCount: number;
};

export type EagleLibraryPreview = {
    libraryPath: string;
    libraryName: string;
    totalItems: number;
    taggedItems: number;
    starredItems: number;
    folders: EagleFolderInfo[];
};

export type EagleImportRequest = {
    libraryPath: string;
    mode?: "readonly_ref" | "copy";
    bucket?: TeamAssetBucket;
    folderIds?: string[];
    minStar?: number;
    onlyTagged?: boolean;
    limit?: number;
    markFeature?: boolean;
};

export type EagleImportResult = {
    scanned: number;
    matched: number;
    created: number;
    updated: number;
    skipped: number;
    mode: string;
    bucket: string;
};

export const TEAM_ASSET_BUCKET_OPTIONS: Array<{ value: TeamAssetBucket; label: string; scope: TeamAssetScope }> = [
    { value: "lighting_sets", label: "光影参考 (Lighting_Sets)", scope: "global" },
    { value: "product_base", label: "产品母图 (Product_Base)", scope: "global" },
    { value: "models_id", label: "模特库 (Models_ID)", scope: "global" },
    { value: "brand_kv", label: "品牌基因 (Brand_KV)", scope: "global" },
    { value: "selected", label: "项目初选 (Selected)", scope: "project" },
    { value: "final_delivery", label: "终稿交付 (Final_Delivery)", scope: "project" },
    { value: "raw_gen", label: "抽卡初稿 (Raw_Gen)", scope: "project" },
];

export const TEAM_ASSET_QC_OPTIONS: Array<{ value: TeamAssetQCStatus; label: string; color: string }> = [
    { value: "raw", label: "待筛", color: "default" },
    { value: "structure_ok", label: "产品结构OK", color: "blue" },
    { value: "needs_retouch", label: "需PS换产品", color: "orange" },
    { value: "light_master", label: "光影极佳(可偷光)", color: "purple" },
    { value: "client_approved", label: "甲方已过", color: "green" },
];

export function teamAssetBucketLabel(bucket: string): string {
    return TEAM_ASSET_BUCKET_OPTIONS.find((item) => item.value === bucket)?.label || bucket;
}

export function teamAssetQCMeta(status: string) {
    return TEAM_ASSET_QC_OPTIONS.find((item) => item.value === status) || { value: status, label: status || "待筛", color: "default" };
}

export async function fetchTeamAssets(token: string, query: TeamAssetQuery = {}) {
    const params: ApiParams = {
        keyword: query.keyword,
        scope: query.scope,
        bucket: query.bucket,
        projectName: query.projectName,
        qcStatus: query.qcStatus,
        sourceType: query.sourceType,
        eagleFolder: query.eagleFolder,
        tag: query.tag,
        featured: query.featured === undefined ? undefined : String(query.featured),
        includeRaw: query.includeRaw ? "true" : undefined,
        page: query.page,
        pageSize: query.pageSize,
    };
    return apiGet<TeamAssetListResponse>("/api/v1/team-assets", compactApiParams(params), token);
}

export async function fetchTeamAssetStats(token: string) {
    return apiGet<TeamAssetStats>("/api/v1/team-assets/stats", undefined, token);
}

export async function uploadTeamAssetJSON(
    token: string,
    payload: {
        scope?: TeamAssetScope;
        bucket?: TeamAssetBucket;
        projectName?: string;
        title?: string;
        sourceType?: "upload" | "canvas_gen";
        filename?: string;
        dataUrl: string;
        tags?: string[];
        qcStatus?: TeamAssetQCStatus;
        featured?: boolean;
        annotation?: string;
        prompt?: string;
        modelName?: string;
        parentAssetIds?: string[];
        lineageExtra?: string;
    },
) {
    return apiPost<TeamAsset>("/api/v1/team-assets/upload", payload, token);
}

export async function uploadTeamAssetFile(token: string, formData: FormData) {
    return apiPostForm<TeamAsset>("/api/v1/team-assets/upload", formData, token);
}

export async function updateTeamAsset(
    token: string,
    id: string,
    patch: {
        title?: string;
        scope?: TeamAssetScope;
        bucket?: TeamAssetBucket;
        projectName?: string;
        tags?: string[];
        qcStatus?: TeamAssetQCStatus;
        featured?: boolean;
        annotation?: string;
        prompt?: string;
    },
) {
    return apiPatch<TeamAsset>(`/api/v1/team-assets/${encodeURIComponent(id)}`, patch, token);
}

export async function deleteTeamAsset(token: string, id: string) {
    return apiDelete<boolean>(`/api/v1/team-assets/${encodeURIComponent(id)}`, token);
}

export async function previewEagleLibrary(token: string, libraryPath: string) {
    return apiPost<EagleLibraryPreview>("/api/v1/team-assets/eagle/preview", { libraryPath }, token);
}

export async function importEagleLibrary(token: string, req: EagleImportRequest) {
    return apiPost<EagleImportResult>("/api/v1/team-assets/eagle/import", req, token);
}
