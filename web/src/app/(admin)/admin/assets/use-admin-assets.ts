"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App } from "antd";

import {
    deleteTeamAsset,
    fetchTeamAssets,
    fetchTeamAssetStats,
    updateTeamAsset,
    uploadTeamAssetFile,
    type TeamAsset,
    type TeamAssetBucket,
    type TeamAssetQCStatus,
} from "@/services/api/team-assets";
import { useUserStore } from "@/stores/use-user-store";

const defaultPageSize = 20;

export function useAdminAssets() {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const token = useUserStore((state) => state.token);
    const clearSession = useUserStore((state) => state.clearSession);
    const [keyword, setKeyword] = useState("");
    const [bucket, setBucket] = useState("");
    const [qcStatus, setQcStatus] = useState("");
    const [tag, setTag] = useState<string[]>([]);
    const [featuredOnly, setFeaturedOnly] = useState(false);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(defaultPageSize);

    const listQuery = useQuery({
        queryKey: ["admin", "team-assets", token, keyword, bucket, qcStatus, tag, featuredOnly, page, pageSize],
        queryFn: () =>
            fetchTeamAssets(token, {
                keyword,
                bucket,
                qcStatus,
                tag,
                featured: featuredOnly ? true : undefined,
                includeRaw: true,
                page,
                pageSize,
            }),
        enabled: Boolean(token),
        retry: false,
    });

    const statsQuery = useQuery({
        queryKey: ["admin", "team-assets-stats", token],
        queryFn: () => fetchTeamAssetStats(token),
        enabled: Boolean(token),
        retry: false,
    });

    const invalidateAll = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["admin", "team-assets"] }),
            queryClient.invalidateQueries({ queryKey: ["admin", "team-assets-stats"] }),
            queryClient.invalidateQueries({ queryKey: ["canvas-side-team-assets"] }),
            queryClient.invalidateQueries({ queryKey: ["asset-picker-team-assets"] }),
        ]);
    };

    const uploadMutation = useMutation({
        mutationFn: async (payload: { files: File[]; bucket: TeamAssetBucket; projectName?: string; tags?: string[]; featured?: boolean; qcStatus?: TeamAssetQCStatus; annotation?: string }) => {
            const uploaded: TeamAsset[] = [];
            for (const file of payload.files) {
                const fd = new FormData();
                fd.append("file", file);
                fd.append("bucket", payload.bucket);
                fd.append("title", file.name.replace(/\.[^.]+$/, ""));
                if (payload.projectName?.trim()) fd.append("projectName", payload.projectName.trim());
                if (payload.tags?.length) fd.append("tags", payload.tags.join(","));
                if (payload.featured) fd.append("featured", "true");
                if (payload.qcStatus) fd.append("qcStatus", payload.qcStatus);
                if (payload.annotation?.trim()) fd.append("annotation", payload.annotation.trim());
                uploaded.push(await uploadTeamAssetFile(token, fd));
            }
            return uploaded;
        },
        onSuccess: async (uploaded) => {
            await invalidateAll();
            message.success(`已上传 ${uploaded.length} 张图片到团队图片库`);
        },
        onError: (error) => {
            message.error(error instanceof Error ? error.message : "上传失败");
        },
    });

    const updateMutation = useMutation({
        mutationFn: (payload: {
            id: string;
            patch: Parameters<typeof updateTeamAsset>[2];
        }) => updateTeamAsset(token, payload.id, payload.patch),
        onSuccess: async () => {
            await invalidateAll();
            message.success("已更新团队图片信息");
        },
        onError: (error) => {
            message.error(error instanceof Error ? error.message : "更新失败");
        },
    });

    const deleteMutation = useMutation({
        mutationFn: (id: string) => deleteTeamAsset(token, id),
        onSuccess: async () => {
            await invalidateAll();
            message.success("已从团队图片库删除");
        },
        onError: (error) => {
            message.error(error instanceof Error ? error.message : "删除失败");
        },
    });

    useEffect(() => {
        if (listQuery.isError) {
            const errorMessage = listQuery.error instanceof Error ? listQuery.error.message : "读取团队图片库失败";
            message.error(errorMessage);
            if (errorMessage.includes("未登录") || errorMessage.includes("权限不足") || errorMessage.includes("登录状态无效")) clearSession();
        }
    }, [clearSession, listQuery.error, listQuery.isError, message]);

    const updateFilters = (next: Partial<{ keyword: string; bucket: string; qcStatus: string; tag: string[]; featuredOnly: boolean; page: number; pageSize: number }>) => {
        const nextState = { keyword, bucket, qcStatus, tag, featuredOnly, page, pageSize, ...next };
        if (
            next.keyword !== undefined ||
            next.bucket !== undefined ||
            next.qcStatus !== undefined ||
            next.tag !== undefined ||
            next.featuredOnly !== undefined ||
            next.pageSize !== undefined
        ) {
            nextState.page = 1;
        }
        setKeyword(nextState.keyword);
        setBucket(nextState.bucket);
        setQcStatus(nextState.qcStatus);
        setTag(nextState.tag);
        setFeaturedOnly(nextState.featuredOnly);
        setPage(nextState.page);
        setPageSize(nextState.pageSize);
    };

    const data = listQuery.data;

    return {
        assets: data?.items || [],
        topTags: data?.topTags || [],
        stats: statsQuery.data || null,
        assetRoot: data?.assetRoot || statsQuery.data?.assetRoot || "",
        keyword,
        bucket,
        qcStatus,
        tag,
        featuredOnly,
        page,
        pageSize,
        total: data?.total || 0,
        isLoading: listQuery.isFetching || uploadMutation.isPending || updateMutation.isPending || deleteMutation.isPending,
        uploading: uploadMutation.isPending,
        searchAssets: (value = keyword) => updateFilters({ keyword: value }),
        changeBucket: (value: string) => updateFilters({ bucket: value }),
        changeQcStatus: (value: string) => updateFilters({ qcStatus: value }),
        changeTag: (value: string[]) => updateFilters({ tag: value }),
        changeFeaturedOnly: (value: boolean) => updateFilters({ featuredOnly: value }),
        changePage: (value: number) => updateFilters({ page: value }),
        changePageSize: (value: number) => updateFilters({ pageSize: value }),
        resetFilters: () => updateFilters({ keyword: "", bucket: "", qcStatus: "", tag: [], featuredOnly: false, page: 1, pageSize: defaultPageSize }),
        refreshAssets: async () => {
            await Promise.all([listQuery.refetch(), statsQuery.refetch()]);
        },
        uploadFiles: uploadMutation.mutateAsync,
        updateAsset: (id: string, patch: Parameters<typeof updateTeamAsset>[2]) => updateMutation.mutateAsync({ id, patch }),
        deleteAsset: (id: string) => deleteMutation.mutateAsync(id),
    };
}
