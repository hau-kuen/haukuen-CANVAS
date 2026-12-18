"use client";

import { Copy, FolderGit2, FolderPlus, Search, Star, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Card, Checkbox, Descriptions, Drawer, Empty, Form, Image, Input, InputNumber, Modal, Pagination, Select, Space, Spin, Switch, Tag, Tooltip, Typography } from "antd";

import { useCopyText } from "@/hooks/use-copy-text";
import { cn } from "@/lib/utils";
import {
    TEAM_ASSET_BUCKET_OPTIONS,
    TEAM_ASSET_QC_OPTIONS,
    deleteTeamAsset,
    fetchTeamAssets,
    importEagleLibrary,
    previewEagleLibrary,
    teamAssetBucketLabel,
    teamAssetQCMeta,
    updateTeamAsset,
    uploadTeamAssetFile,
    type EagleLibraryPreview,
    type TeamAsset,
    type TeamAssetBucket,
    type TeamAssetQCStatus,
} from "@/services/api/team-assets";
import { useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";

const PAGE_SIZE = 24;

export default function AssetLibraryPage() {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const queryClient = useQueryClient();
    const token = useUserStore((state) => state.token);
    const user = useUserStore((state) => state.user);
    const addAsset = useAssetStore((state) => state.addAsset);

    const isAdmin = user?.role === "admin";
    const canUpload = isAdmin || user?.permissions?.canUploadTeamAsset !== false;
    const canCurate = isAdmin || user?.permissions?.canCurateTeamAsset === true;
    const canDeleteOthers = isAdmin || user?.permissions?.canDeleteTeamAsset === true;

    const [keyword, setKeyword] = useState("");
    const [selectedBucket, setSelectedBucket] = useState("");
    const [selectedQC, setSelectedQC] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [onlyFeatured, setOnlyFeatured] = useState(false);
    const [page, setPage] = useState(1);
    const [selectedAsset, setSelectedAsset] = useState<TeamAsset | null>(null);

    const [uploadOpen, setUploadOpen] = useState(false);
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [uploadForm] = Form.useForm();

    const [eagleOpen, setEagleOpen] = useState(false);
    const [eaglePath, setEaglePath] = useState(String.raw`E:\摄影图片收集\摄影图片收集.library`);
    const [eaglePreview, setEaglePreview] = useState<EagleLibraryPreview | null>(null);
    const [eagleFolderIds, setEagleFolderIds] = useState<string[]>([]);
    const [eagleMode, setEagleMode] = useState<"readonly_ref" | "copy">("readonly_ref");
    const [eagleBucket, setEagleBucket] = useState<TeamAssetBucket>("lighting_sets");
    const [eagleMinStar, setEagleMinStar] = useState(0);
    const [eagleOnlyTagged, setEagleOnlyTagged] = useState(false);
    const [eagleLimit, setEagleLimit] = useState(200);

    const query = useQuery({
        queryKey: ["team-assets", token, keyword, selectedBucket, selectedQC, selectedTags, onlyFeatured, page],
        queryFn: () =>
            fetchTeamAssets(token, {
                keyword,
                bucket: selectedBucket || undefined,
                qcStatus: selectedQC || undefined,
                tag: selectedTags,
                featured: onlyFeatured ? true : undefined,
                includeRaw: selectedBucket === "raw_gen",
                page,
                pageSize: PAGE_SIZE,
            }),
        enabled: Boolean(token),
        placeholderData: (prev) => prev,
        retry: false,
    });

    useEffect(() => {
        if (query.isError) {
            message.error(query.error instanceof Error ? query.error.message : "加载团队资产库失败");
        }
    }, [message, query.error, query.isError]);

    const uploadMutation = useMutation({
        mutationFn: async () => {
            if (!uploadFile) throw new Error("请先选择图片文件");
            const values = await uploadForm.validateFields();
            const fd = new FormData();
            fd.append("file", uploadFile);
            fd.append("bucket", values.bucket || "lighting_sets");
            if (values.projectName) fd.append("projectName", String(values.projectName).trim());
            if (values.title) fd.append("title", String(values.title).trim());
            if (values.qcStatus) fd.append("qcStatus", values.qcStatus);
            if (values.annotation) fd.append("annotation", String(values.annotation).trim());
            if (values.prompt) fd.append("prompt", String(values.prompt).trim());
            if (values.tags) {
                const parsedTags = String(values.tags)
                    .split(/[,，\n]+/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                fd.append("tags", JSON.stringify(parsedTags));
            }
            return uploadTeamAssetFile(token, fd);
        },
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["team-assets"] });
            message.success("已上传到团队共享资产库");
            setUploadOpen(false);
            setUploadFile(null);
            uploadForm.resetFields();
        },
        onError: (err) => message.error(err instanceof Error ? err.message : "上传失败"),
    });

    const patchMutation = useMutation({
        mutationFn: ({ id, patch }: { id: string; patch: Parameters<typeof updateTeamAsset>[2] }) => updateTeamAsset(token, id, patch),
        onSuccess: async (updated) => {
            await queryClient.invalidateQueries({ queryKey: ["team-assets"] });
            setSelectedAsset((prev) => (prev?.id === updated.id ? updated : prev));
            message.success("资产已更新");
        },
        onError: (err) => message.error(err instanceof Error ? err.message : "更新失败"),
    });

    const deleteMutation = useMutation({
        mutationFn: (id: string) => deleteTeamAsset(token, id),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["team-assets"] });
            setSelectedAsset(null);
            message.success("已从团队库移除");
        },
        onError: (err) => message.error(err instanceof Error ? err.message : "删除失败"),
    });

    const previewEagleMutation = useMutation({
        mutationFn: () => previewEagleLibrary(token, eaglePath),
        onSuccess: (res) => {
            setEaglePreview(res);
            setEagleFolderIds([]);
            message.success(`扫描完成：共 ${res.totalItems.toLocaleString()} 张，已标 ${res.taggedItems.toLocaleString()} 张`);
        },
        onError: (err) => message.error(err instanceof Error ? err.message : "扫描 Eagle 失败"),
    });

    const importEagleMutation = useMutation({
        mutationFn: () =>
            importEagleLibrary(token, {
                libraryPath: eaglePath,
                mode: eagleMode,
                bucket: eagleBucket,
                folderIds: eagleFolderIds,
                minStar: eagleMinStar,
                onlyTagged: eagleOnlyTagged,
                limit: eagleLimit,
            }),
        onSuccess: async (res) => {
            await queryClient.invalidateQueries({ queryKey: ["team-assets"] });
            message.success(`Eagle 同步完成：新增 ${res.created} 张，更新 ${res.updated} 张（跳过 ${res.skipped} 张）`);
            setEagleOpen(false);
        },
        onError: (err) => message.error(err instanceof Error ? err.message : "Eagle 导入失败"),
    });

    const items = query.data?.items || [];
    const total = query.data?.total || 0;
    const topTags = query.data?.topTags || [];
    const assetRoot = query.data?.assetRoot || "";

    const groupedTagList = useMemo(() => topTags.slice(0, 48), [topTags]);

    const toggleTag = (tag: string) => {
        setPage(1);
        setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
    };

    const saveToMyAssets = async (asset: TeamAsset) => {
        try {
            if (useAssetStore.getState().assets.some((item) => item.metadata?.source === "team-asset" && item.metadata.assetId === asset.id)) {
                message.info("该素材已在我的素材中");
                return;
            }
            const resp = await fetch(asset.fileUrl);
            const blob = await resp.blob();
            const bitmap = await createImageBitmap(blob);
            const { width, height } = bitmap;
            bitmap.close();
            addAsset({
                kind: "image",
                title: asset.title,
                coverUrl: asset.thumbUrl || asset.fileUrl,
                tags: asset.tags,
                category: teamAssetBucketLabel(asset.bucket),
                source: "团队资产库",
                data: {
                    dataUrl: asset.fileUrl,
                    width: asset.width || width,
                    height: asset.height || height,
                    bytes: asset.sizeBytes || blob.size,
                    mimeType: asset.mimeType || blob.type || "image/jpeg",
                },
                metadata: {
                    source: "team-asset",
                    assetId: asset.id,
                    prompt: asset.prompt || "",
                    model: asset.modelName || "",
                    notes: asset.annotation || "",
                },
            });
            message.success("已加入我的素材，可在画布直接使用");
        } catch {
            message.error("加入失败，请确认图片可访问");
        }
    };

    if (!query.data && !query.isError) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spin />
            </div>
        );
    }

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] px-6 py-6 [background-size:16px_16px] dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]">
                <div className="mx-auto max-w-7xl space-y-5 pb-10">
                    <div className="flex flex-wrap items-end justify-between gap-4">
                        <div>
                            <h1 className="text-2xl font-semibold tracking-tight text-stone-950 dark:text-stone-100">团队共享资产库</h1>
                            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                                局域网统一母库与项目库 · 共 {total.toLocaleString()} 条资产{assetRoot ? ` · 服务器目录：${assetRoot}` : ""}
                            </p>
                        </div>
                        <Space wrap>
                            {canCurate ? (
                                <Button icon={<FolderGit2 className="size-4" />} onClick={() => setEagleOpen(true)}>
                                    导入 Eagle 资源库
                                </Button>
                            ) : null}
                            {canUpload ? (
                                <Button type="primary" icon={<Upload className="size-4" />} onClick={() => setUploadOpen(true)}>
                                    上传到团队库
                                </Button>
                            ) : null}
                        </Space>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                        <Input
                            className="max-w-md flex-1"
                            prefix={<Search className="size-4 text-stone-400" />}
                            value={keyword}
                            allowClear
                            placeholder="搜索标题、美术注释、提示词、Eagle 摄影师目录或标签..."
                            onChange={(event) => {
                                setPage(1);
                                setKeyword(event.target.value);
                            }}
                        />
                        <Select
                            allowClear
                            style={{ width: 170 }}
                            placeholder="质检状态"
                            value={selectedQC || undefined}
                            options={TEAM_ASSET_QC_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(val) => {
                                setPage(1);
                                setSelectedQC(val || "");
                            }}
                        />
                        <Space size={6}>
                            <Switch
                                size="small"
                                checked={onlyFeatured}
                                onChange={(checked) => {
                                    setPage(1);
                                    setOnlyFeatured(checked);
                                }}
                            />
                            <span className="text-xs text-stone-600 dark:text-stone-300">仅看精选</span>
                        </Space>
                    </div>

                    <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="mr-1 text-xs font-medium text-stone-500 dark:text-stone-400">目录</span>
                            {[{ value: "", label: "全部团队资产" }, ...TEAM_ASSET_BUCKET_OPTIONS].map((item) => (
                                <Tag.CheckableTag
                                    key={item.value || "all"}
                                    checked={selectedBucket === item.value}
                                    className={cn("prompt-filter-tag", selectedBucket === item.value && "is-active")}
                                    onChange={() => {
                                        setPage(1);
                                        setSelectedBucket(item.value);
                                    }}
                                >
                                    {item.label}
                                </Tag.CheckableTag>
                            ))}
                        </div>

                        {groupedTagList.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="mr-1 text-xs font-medium text-stone-500 dark:text-stone-400">多维交集标签</span>
                                {selectedTags.length > 0 ? (
                                    <Button
                                        size="small"
                                        type="link"
                                        className="!h-6 !px-1.5 !text-xs"
                                        onClick={() => {
                                            setPage(1);
                                            setSelectedTags([]);
                                        }}
                                    >
                                        清除已选 ({selectedTags.length})
                                    </Button>
                                ) : null}
                                {groupedTagList.map((facet) => (
                                    <Tag.CheckableTag
                                        key={facet.name}
                                        checked={selectedTags.includes(facet.name)}
                                        className={cn("prompt-filter-tag", selectedTags.includes(facet.name) && "is-active")}
                                        onChange={() => toggleTag(facet.name)}
                                    >
                                        {facet.name} ({facet.count})
                                    </Tag.CheckableTag>
                                ))}
                            </div>
                        ) : null}
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                        {items.map((asset) => {
                            const qc = teamAssetQCMeta(asset.qcStatus);
                            return (
                                <Card
                                    key={asset.id}
                                    hoverable
                                    className="overflow-hidden"
                                    styles={{ body: { padding: 12 } }}
                                    cover={
                                        <div className="relative aspect-[4/5] w-full cursor-pointer overflow-hidden bg-stone-100 dark:bg-stone-900" onClick={() => setSelectedAsset(asset)}>
                                            <img src={asset.thumbUrl || asset.fileUrl} alt={asset.title} loading="lazy" className="h-full w-full object-cover" />
                                            <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                                                <Tag color={qc.color} className="!m-0 !text-[11px]">
                                                    {qc.label}
                                                </Tag>
                                                {asset.sourceType === "eagle_ref" ? (
                                                    <Tag color="cyan" className="!m-0 !text-[11px]">
                                                        Eagle引用
                                                    </Tag>
                                                ) : null}
                                            </div>
                                            {canCurate ? (
                                                <Tooltip title={asset.featured ? "取消精选" : "标为精选"}>
                                                    <button
                                                        type="button"
                                                        className="absolute right-2 top-2 inline-flex size-7 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black/75"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            patchMutation.mutate({ id: asset.id, patch: { featured: !asset.featured } });
                                                        }}
                                                    >
                                                        <Star className={cn("size-3.5", asset.featured && "fill-amber-400 text-amber-400")} />
                                                    </button>
                                                </Tooltip>
                                            ) : asset.featured ? (
                                                <span className="absolute right-2 top-2 inline-flex size-6 items-center justify-center rounded-full bg-black/55">
                                                    <Star className="size-3.5 fill-amber-400 text-amber-400" />
                                                </span>
                                            ) : null}
                                        </div>
                                    }
                                >
                                    <div className="space-y-2">
                                        <div className="flex items-start justify-between gap-2">
                                            <Typography.Text strong ellipsis className="cursor-pointer text-sm" onClick={() => setSelectedAsset(asset)}>
                                                {asset.title}
                                            </Typography.Text>
                                            {asset.prompt ? (
                                                <Tag color="geekblue" className="!m-0 shrink-0 !text-[10px]">
                                                    含词
                                                </Tag>
                                            ) : null}
                                        </div>
                                        {asset.eagleFolder || asset.projectName ? (
                                            <div className="truncate text-[11px] text-stone-500 dark:text-stone-400">
                                                {asset.eagleFolder || `项目：${asset.projectName}`}
                                            </div>
                                        ) : null}
                                        {asset.annotation ? (
                                            <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} className="!mb-0 !text-xs">
                                                {asset.annotation}
                                            </Typography.Paragraph>
                                        ) : null}
                                        <div className="flex flex-wrap gap-1">
                                            {asset.tags.slice(0, 4).map((tag) => (
                                                <Tag key={tag} className="!m-0 !text-[10px]">
                                                    {tag}
                                                </Tag>
                                            ))}
                                            {asset.tags.length > 4 ? <Tag className="!m-0 !text-[10px]">+{asset.tags.length - 4}</Tag> : null}
                                        </div>
                                        <div className="flex items-center justify-between pt-1">
                                            <Button size="small" icon={<FolderPlus className="size-3.5" />} onClick={() => void saveToMyAssets(asset)}>
                                                加入我的素材
                                            </Button>
                                            <Button size="small" type="text" onClick={() => setSelectedAsset(asset)}>
                                                详情
                                            </Button>
                                        </div>
                                    </div>
                                </Card>
                            );
                        })}
                    </div>

                    {!items.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无符合条件的团队资产，可点击右上角上传或导入本地 Eagle 库" className="py-16" /> : null}

                    {total > PAGE_SIZE ? (
                        <div className="flex justify-center">
                            <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={(next) => setPage(next)} />
                        </div>
                    ) : null}
                </div>
            </main>

            <Drawer title="团队资产详情与血缘" open={Boolean(selectedAsset)} size="large" onClose={() => setSelectedAsset(null)}>
                {selectedAsset ? (
                    <div className="space-y-4">
                        <Image src={selectedAsset.fileUrl} alt={selectedAsset.title} className="max-h-[420px] rounded-lg object-contain" />
                        <Descriptions size="small" column={2} bordered>
                            <Descriptions.Item label="标题" span={2}>{selectedAsset.title}</Descriptions.Item>
                            <Descriptions.Item label="目录">{teamAssetBucketLabel(selectedAsset.bucket)}</Descriptions.Item>
                            <Descriptions.Item label="质检状态">
                                {canCurate ? (
                                    <Select
                                        size="small"
                                        style={{ width: 150 }}
                                        value={selectedAsset.qcStatus}
                                        options={TEAM_ASSET_QC_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                                        onChange={(qcStatus: TeamAssetQCStatus) => patchMutation.mutate({ id: selectedAsset.id, patch: { qcStatus } })}
                                    />
                                ) : (
                                    <Tag color={teamAssetQCMeta(selectedAsset.qcStatus).color}>{teamAssetQCMeta(selectedAsset.qcStatus).label}</Tag>
                                )}
                            </Descriptions.Item>
                            <Descriptions.Item label="尺寸">{selectedAsset.width && selectedAsset.height ? `${selectedAsset.width} × ${selectedAsset.height}` : "-"}</Descriptions.Item>
                            <Descriptions.Item label="存储模式">{selectedAsset.storageMode === "external_readonly" ? "Eagle 只读引用（零复制）" : "服务器托管"}</Descriptions.Item>
                            <Descriptions.Item label="上传者">{selectedAsset.ownerName || "-"}</Descriptions.Item>
                            <Descriptions.Item label="来源目录">{selectedAsset.eagleFolder || selectedAsset.projectName || "-"}</Descriptions.Item>
                            {selectedAsset.modelName ? <Descriptions.Item label="生成模型" span={2}>{selectedAsset.modelName}</Descriptions.Item> : null}
                            {selectedAsset.parentAssetIds?.length ? (
                                <Descriptions.Item label="上游血缘 ID" span={2}>
                                    {selectedAsset.parentAssetIds.join(", ")}
                                </Descriptions.Item>
                            ) : null}
                        </Descriptions>

                        {selectedAsset.annotation ? (
                            <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                                <div className="mb-1 text-xs font-medium text-stone-500">美术注释</div>
                                <div className="whitespace-pre-wrap text-sm">{selectedAsset.annotation}</div>
                            </div>
                        ) : null}

                        {selectedAsset.prompt ? (
                            <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                                <div className="mb-1 flex items-center justify-between">
                                    <span className="text-xs font-medium text-stone-500">生成提示词配方</span>
                                    <Button size="small" type="text" icon={<Copy className="size-3.5" />} onClick={() => copyText(selectedAsset.prompt)}>
                                        复制
                                    </Button>
                                </div>
                                <div className="whitespace-pre-wrap text-xs leading-5">{selectedAsset.prompt}</div>
                            </div>
                        ) : null}

                        <div className="flex flex-wrap gap-1.5">
                            {selectedAsset.tags.map((tag) => (
                                <Tag key={tag}>{tag}</Tag>
                            ))}
                        </div>

                        <Space wrap>
                            <Button type="primary" icon={<FolderPlus className="size-4" />} onClick={() => void saveToMyAssets(selectedAsset)}>
                                加入我的素材
                            </Button>
                            {canCurate ? (
                                <Button
                                    icon={<Star className="size-4" />}
                                    onClick={() => patchMutation.mutate({ id: selectedAsset.id, patch: { featured: !selectedAsset.featured } })}
                                >
                                    {selectedAsset.featured ? "取消精选" : "标为精选"}
                                </Button>
                            ) : null}
                            {selectedAsset.ownerUserId === user?.id || canDeleteOthers ? (
                                <Button
                                    danger
                                    icon={<Trash2 className="size-4" />}
                                    loading={deleteMutation.isPending}
                                    onClick={() => deleteMutation.mutate(selectedAsset.id)}
                                >
                                    {selectedAsset.storageMode === "external_readonly" ? "移出索引（不删原图）" : "删除资产"}
                                </Button>
                            ) : null}
                        </Space>
                    </div>
                ) : null}
            </Drawer>

            <Modal
                title="上传到团队共享资产库"
                open={uploadOpen}
                onCancel={() => setUploadOpen(false)}
                onOk={() => uploadMutation.mutate()}
                confirmLoading={uploadMutation.isPending}
                okText="上传入库"
                cancelText="取消"
            >
                <Form form={uploadForm} layout="vertical" initialValues={{ bucket: "lighting_sets", qcStatus: "structure_ok" }}>
                    <Form.Item label="选择图片" required>
                        <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                        />
                    </Form.Item>
                    <Form.Item name="bucket" label="归属目录">
                        <Select options={TEAM_ASSET_BUCKET_OPTIONS.map((item) => ({ value: item.value, label: item.label }))} />
                    </Form.Item>
                    <Form.Item name="projectName" label="项目/企划名（项目库时填写）">
                        <Input placeholder="例如：Run_FW26_跑鞋KV" />
                    </Form.Item>
                    <Form.Item name="title" label="标题">
                        <Input placeholder="留空自动使用文件名" />
                    </Form.Item>
                    <Form.Item name="tags" label="分面标签（逗号分隔）">
                        <Input placeholder="例如：赛道/专业跑步, 动作/抬脚秀鞋, 机位/贴地仰拍" />
                    </Form.Item>
                    <Form.Item name="annotation" label="美术指导注释">
                        <Input.TextArea rows={2} placeholder="核心看点 / KV 复用说明" />
                    </Form.Item>
                    <Form.Item name="prompt" label="提示词（可选）">
                        <Input.TextArea rows={2} placeholder="生成该图使用的完整提示词" />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title="纯只读导入本地 Eagle 资源库"
                open={eagleOpen}
                width={680}
                onCancel={() => setEagleOpen(false)}
                onOk={() => importEagleMutation.mutate()}
                confirmLoading={importEagleMutation.isPending}
                okText="开始增量同步"
                cancelText="取消"
            >
                <div className="space-y-4">
                    <div className="rounded-md bg-stone-100 p-3 text-xs text-stone-600 dark:bg-stone-900 dark:text-stone-300">
                        安全保障：纯只读读取 Eagle <code>metadata.json</code>，绝不写入或删除你的 Eagle 原库文件。默认「只读零复制引用」不重复占硬盘，重复执行自动增量更新标签和注释。
                    </div>
                    <Space.Compact style={{ width: "100%" }}>
                        <Input value={eaglePath} onChange={(e) => setEaglePath(e.target.value)} placeholder="输入服务器本地 .library 路径" />
                        <Button type="primary" loading={previewEagleMutation.isPending} onClick={() => previewEagleMutation.mutate()}>
                            只读扫描目录
                        </Button>
                    </Space.Compact>

                    {eaglePreview ? (
                        <div className="space-y-3 rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                            <div className="text-xs">
                                库名：<strong>{eaglePreview.libraryName}</strong> · 总计 <strong>{eaglePreview.totalItems.toLocaleString()}</strong> 张 · 已打标{" "}
                                <strong>{eaglePreview.taggedItems.toLocaleString()}</strong> 张 · 已评星 <strong>{eaglePreview.starredItems.toLocaleString()}</strong> 张
                            </div>
                            <div className="max-h-40 overflow-y-auto">
                                <Checkbox.Group
                                    value={eagleFolderIds}
                                    onChange={(vals) => setEagleFolderIds(vals as string[])}
                                    className="flex flex-col gap-1"
                                >
                                    {eaglePreview.folders.map((f) => (
                                        <Checkbox key={f.id} value={f.id}>
                                            <span className="text-xs">
                                                {f.fullPath}（{f.itemCount.toLocaleString()} 张 / 已标 {f.taggedCount}）
                                            </span>
                                        </Checkbox>
                                    ))}
                                </Checkbox.Group>
                            </div>
                            <div className="text-[11px] text-stone-500">不勾选文件夹则按下方筛选条件扫描整个库。</div>
                        </div>
                    ) : null}

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <div className="mb-1 text-xs text-stone-500">存储模式</div>
                            <Select
                                style={{ width: "100%" }}
                                value={eagleMode}
                                onChange={(val) => setEagleMode(val)}
                                options={[
                                    { value: "readonly_ref", label: "只读零复制引用（推荐，省空间）" },
                                    { value: "copy", label: "拷贝进服务器托管目录" },
                                ]}
                            />
                        </div>
                        <div>
                            <div className="mb-1 text-xs text-stone-500">导入目标目录</div>
                            <Select
                                style={{ width: "100%" }}
                                value={eagleBucket}
                                onChange={(val) => setEagleBucket(val)}
                                options={TEAM_ASSET_BUCKET_OPTIONS.filter((b) => b.scope === "global").map((b) => ({ value: b.value, label: b.label }))}
                            />
                        </div>
                        <div>
                            <div className="mb-1 text-xs text-stone-500">最低星级过滤（0=不限）</div>
                            <InputNumber min={0} max={5} value={eagleMinStar} onChange={(v) => setEagleMinStar(Number(v) || 0)} style={{ width: "100%" }} />
                        </div>
                        <div>
                            <div className="mb-1 text-xs text-stone-500">单次最多同步条数</div>
                            <InputNumber min={10} max={50000} step={100} value={eagleLimit} onChange={(v) => setEagleLimit(Number(v) || 200)} style={{ width: "100%" }} />
                        </div>
                    </div>
                    <Checkbox checked={eagleOnlyTagged} onChange={(e) => setEagleOnlyTagged(e.target.checked)}>
                        仅同步已有标签的图片（推荐：配合 AI 打标批处理，避免未标图混入）
                    </Checkbox>
                </div>
            </Modal>
        </div>
    );
}
