"use client";

import { useEffect, useMemo, useState } from "react";
import { App, Input, Modal, Select, TreeSelect } from "antd";
import { useQuery } from "@tanstack/react-query";

import {
    fetchAssetHubFolders,
    fetchAssetHubTags,
    saveAssetToHub,
    type AssetHubFolderNode,
    type AssetHubItem,
} from "@/services/api/asset-hub";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasNodeData } from "../types";

type FolderTreeOption = {
    value: string;
    title: string;
    children?: FolderTreeOption[];
};

function toTreeSelectData(nodes: AssetHubFolderNode[]): FolderTreeOption[] {
    return nodes.map((node) => ({
        value: node.id,
        title: typeof node.assetCount === "number" ? `${node.name} (${node.assetCount})` : node.name,
        children: node.children?.length ? toTreeSelectData(node.children) : undefined,
    }));
}

export function CanvasAssetHubSaveDialog({
    open,
    nodes,
    projectId,
    projectTitle,
    onClose,
    onSaved,
}: {
    open: boolean;
    nodes: CanvasNodeData[];
    projectId: string;
    projectTitle: string;
    onClose: () => void;
    onSaved?: (results: Array<{ nodeId: string; asset: AssetHubItem }>) => void;
}) {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const [name, setName] = useState("");
    const [folderIds, setFolderIds] = useState<string[]>([]);
    const [tags, setTags] = useState<string[]>([]);
    const [annotation, setAnnotation] = useState("");
    const [saving, setSaving] = useState(false);

    const foldersQuery = useQuery({
        queryKey: ["asset-hub-folders", token],
        queryFn: () => fetchAssetHubFolders(token),
        enabled: open && Boolean(token),
        staleTime: 30_000,
    });

    const tagsQuery = useQuery({
        queryKey: ["asset-hub-tags", token],
        queryFn: () => fetchAssetHubTags(token),
        enabled: open && Boolean(token),
        staleTime: 30_000,
    });

    const treeData = useMemo(() => toTreeSelectData(foldersQuery.data?.tree || []), [foldersQuery.data?.tree]);
    const tagOptions = useMemo(
        () => (tagsQuery.data?.items || []).map((tag) => ({ label: tag.name, value: tag.name })),
        [tagsQuery.data?.items],
    );

    useEffect(() => {
        if (!open) return;
        if (nodes.length === 1) {
            setName(nodes[0].title || nodes[0].metadata?.prompt?.slice(0, 28) || "画布图片");
        } else {
            setName("");
        }
        setAnnotation("");
    }, [nodes, open]);

    const handleSubmit = async () => {
        if (!token || !nodes.length) return;
        setSaving(true);
        try {
            const savedResults: Array<{ nodeId: string; asset: AssetHubItem }> = [];
            let failed = 0;

            for (const node of nodes) {
                const content = node.metadata?.content || "";
                if (!content && !node.metadata?.storageKey) continue;
                try {
                    const res = await saveAssetToHub(token, {
                        hubAssetId: node.metadata?.hubAssetId || undefined,
                        storageKey: node.metadata?.storageKey || undefined,
                        imageUrl: content.startsWith("data:") ? undefined : content,
                        dataUrl: content.startsWith("data:") ? content : undefined,
                        name: nodes.length === 1 && name.trim() ? name.trim() : node.title || "画布图片",
                        folderIds,
                        tags,
                        annotation: annotation.trim() || undefined,
                        prompt: node.metadata?.prompt || undefined,
                        model: node.metadata?.model || undefined,
                        projectId,
                        projectTitle,
                        nodeId: node.id,
                    });
                    if (res.asset) {
                        savedResults.push({ nodeId: node.id, asset: res.asset });
                    }
                } catch {
                    failed += 1;
                }
            }

            if (savedResults.length > 0) {
                onSaved?.(savedResults);
                message.success(
                    failed > 0
                        ? `已保存 ${savedResults.length} 张到团队图库（${failed} 张失败）`
                        : savedResults.length === 1
                            ? "已保存到团队图库并归档转正"
                            : `已保存 ${savedResults.length} 张图片到团队图库`,
                );
                onClose();
            } else {
                message.error("保存到团队图库失败，请确认图库服务在线");
            }
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            open={open}
            title={nodes.length > 1 ? `存入团队图库（${nodes.length} 张）` : "存入团队图库"}
            okText="保存入库"
            cancelText="取消"
            confirmLoading={saving}
            onOk={() => void handleSubmit()}
            onCancel={onClose}
            destroyOnHidden
        >
            <div className="space-y-3 pt-2">
                {nodes.length === 1 ? (
                    <div>
                        <div className="mb-1 text-xs opacity-70">图片名称</div>
                        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="输入便于检索的名称" />
                    </div>
                ) : (
                    <div className="rounded-lg border border-black/10 px-3 py-2 text-xs dark:border-white/10">
                        将批量保存 <span className="font-semibold">{nodes.length}</span> 张画布图片到团队图库（自动携带 AI 提示词与模型信息）
                    </div>
                )}

                <div>
                    <div className="mb-1 text-xs opacity-70">目标文件夹（可多选，留空进入未归类）</div>
                    <TreeSelect
                        className="w-full"
                        treeData={treeData}
                        value={folderIds}
                        onChange={(vals) => setFolderIds(Array.isArray(vals) ? vals : [])}
                        treeCheckable
                        allowClear
                        showSearch
                        treeNodeFilterProp="title"
                        placeholder="选择团队图库文件夹"
                        loading={foldersQuery.isLoading}
                    />
                </div>

                <div>
                    <div className="mb-1 text-xs opacity-70">标签</div>
                    <Select
                        mode="tags"
                        className="w-full"
                        value={tags}
                        onChange={setTags}
                        options={tagOptions}
                        placeholder="选择已有标签或直接输入新标签回车"
                        allowClear
                    />
                </div>

                <div>
                    <div className="mb-1 text-xs opacity-70">备注</div>
                    <Input.TextArea
                        rows={2}
                        value={annotation}
                        onChange={(e) => setAnnotation(e.target.value)}
                        placeholder="可选：补充使用说明或拍摄/修图备注"
                    />
                </div>
            </div>
        </Modal>
    );
}
