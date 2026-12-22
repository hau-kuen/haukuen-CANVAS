"use client";

import { CopyOutlined, DeleteOutlined, EditOutlined, EyeOutlined, ReloadOutlined, SearchOutlined, StarFilled, UploadOutlined } from "@ant-design/icons";
import { ProTable, type ProColumns } from "@ant-design/pro-components";
import { Button, Card, Col, Flex, Form, Image, Input, Modal, Row, Select, Space, Statistic, Switch, Tag, Tooltip, Typography } from "antd";
import { useEffect, useRef, useState } from "react";

import { useCopyText } from "@/hooks/use-copy-text";
import { formatBytes } from "@/lib/image-utils";
import {
    TEAM_ASSET_BUCKET_OPTIONS,
    TEAM_ASSET_QC_OPTIONS,
    teamAssetBucketLabel,
    teamAssetQCMeta,
    type TeamAsset,
    type TeamAssetBucket,
    type TeamAssetQCStatus,
} from "@/services/api/team-assets";
import { useAdminAssets } from "./use-admin-assets";

type EditFormValues = {
    title: string;
    bucket: TeamAssetBucket;
    projectName?: string;
    qcStatus: TeamAssetQCStatus;
    featured: boolean;
    tagText?: string;
    annotation?: string;
    prompt?: string;
};

type UploadFormValues = {
    bucket: TeamAssetBucket;
    projectName?: string;
    qcStatus: TeamAssetQCStatus;
    featured: boolean;
    tagText?: string;
    annotation?: string;
};

export default function AdminAssetsPage() {
    const {
        assets,
        topTags,
        stats,
        assetRoot,
        keyword,
        bucket,
        qcStatus,
        tag,
        featuredOnly,
        page,
        pageSize,
        total,
        isLoading,
        uploading,
        searchAssets,
        changeBucket,
        changeQcStatus,
        changeTag,
        changeFeaturedOnly,
        changePage,
        changePageSize,
        resetFilters,
        refreshAssets,
        uploadFiles,
        updateAsset,
        deleteAsset,
    } = useAdminAssets();
    const copyText = useCopyText();
    const [editForm] = Form.useForm<EditFormValues>();
    const [uploadForm] = Form.useForm<UploadFormValues>();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [keywordText, setKeywordText] = useState(keyword);
    const [editingAsset, setEditingAsset] = useState<TeamAsset | null>(null);
    const [detailAsset, setDetailAsset] = useState<TeamAsset | null>(null);
    const [deletingAsset, setDeletingAsset] = useState<TeamAsset | null>(null);
    const [uploadOpen, setUploadOpen] = useState(false);
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);

    useEffect(() => setKeywordText(keyword), [keyword]);

    useEffect(() => {
        if (!editingAsset) return;
        editForm.setFieldsValue({
            title: editingAsset.title,
            bucket: editingAsset.bucket,
            projectName: editingAsset.projectName || "",
            qcStatus: editingAsset.qcStatus || "raw",
            featured: editingAsset.featured,
            tagText: (editingAsset.tags || []).join(", "),
            annotation: editingAsset.annotation || "",
            prompt: editingAsset.prompt || "",
        });
    }, [editingAsset, editForm]);

    const handleSaveEdit = async () => {
        if (!editingAsset) return;
        const values = await editForm.validateFields();
        const tags = (values.tagText || "")
            .split(/[,，\n]/)
            .map((item) => item.trim())
            .filter(Boolean);
        await updateAsset(editingAsset.id, {
            title: values.title.trim(),
            bucket: values.bucket,
            projectName: values.projectName?.trim() || "",
            qcStatus: values.qcStatus,
            featured: values.featured,
            tags,
            annotation: values.annotation?.trim() || "",
            prompt: values.prompt?.trim() || "",
        });
        setEditingAsset(null);
    };

    const handleUploadSubmit = async () => {
        if (!selectedFiles.length) return;
        const values = await uploadForm.validateFields();
        const tags = (values.tagText || "")
            .split(/[,，\n]/)
            .map((item) => item.trim())
            .filter(Boolean);
        await uploadFiles({
            files: selectedFiles,
            bucket: values.bucket,
            projectName: values.projectName,
            qcStatus: values.qcStatus,
            featured: values.featured,
            tags,
            annotation: values.annotation,
        });
        setSelectedFiles([]);
        if (fileInputRef.current) fileInputRef.current.value = "";
        uploadForm.resetFields();
        setUploadOpen(false);
    };

    const columns: ProColumns<TeamAsset>[] = [
        {
            title: "预览",
            dataIndex: "thumbUrl",
            width: 84,
            render: (_, item) => (
                <Image
                    src={item.thumbUrl || item.fileUrl}
                    alt={item.title}
                    width={56}
                    height={44}
                    style={{ objectFit: "cover", borderRadius: 6 }}
                    preview={{ src: item.fileUrl, mask: "大图" }}
                    fallback="/logo.svg"
                />
            ),
        },
        {
            title: "标题 / 提示词",
            dataIndex: "title",
            width: 260,
            render: (_, item) => (
                <div style={{ minWidth: 0 }}>
                    <Typography.Link strong ellipsis style={{ maxWidth: 240, display: "block" }} onClick={() => setDetailAsset(item)}>
                        {item.featured ? <StarFilled style={{ color: "#f59e0b", marginRight: 6 }} /> : null}
                        {item.title || "未命名图片"}
                    </Typography.Link>
                    {item.prompt ? (
                        <Typography.Text type="secondary" ellipsis style={{ maxWidth: 240, display: "block", fontSize: 12 }}>
                            {item.prompt}
                        </Typography.Text>
                    ) : null}
                </div>
            ),
        },
        {
            title: "分类桶",
            dataIndex: "bucket",
            width: 150,
            render: (_, item) => (
                <Space direction="vertical" size={2}>
                    <Tag>{teamAssetBucketLabel(item.bucket).split(" (")[0]}</Tag>
                    {item.projectName ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>{item.projectName}</Typography.Text> : null}
                </Space>
            ),
        },
        {
            title: "质检状态",
            dataIndex: "qcStatus",
            width: 124,
            render: (_, item) => {
                const meta = teamAssetQCMeta(item.qcStatus);
                return <Tag color={meta.color}>{meta.label}</Tag>;
            },
        },
        {
            title: "精选",
            dataIndex: "featured",
            width: 76,
            render: (_, item) => (
                <Switch
                    size="small"
                    checked={item.featured}
                    onChange={(checked) => void updateAsset(item.id, { featured: checked })}
                />
            ),
        },
        {
            title: "标签",
            dataIndex: "tags",
            width: 180,
            render: (_, item) => (
                <Space size={[4, 4]} wrap>
                    {(item.tags || []).slice(0, 3).map((t) => (
                        <Tag key={t}>{t}</Tag>
                    ))}
                    {(item.tags || []).length > 3 ? <Tag>+{item.tags.length - 3}</Tag> : null}
                </Space>
            ),
        },
        {
            title: "成员 / 规格",
            dataIndex: "ownerName",
            width: 150,
            render: (_, item) => (
                <Space direction="vertical" size={0}>
                    <Typography.Text style={{ fontSize: 12 }}>{item.ownerName || "系统"}</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {item.width && item.height ? `${item.width}×${item.height}` : "-"} · {formatBytes(item.sizeBytes || 0)}
                    </Typography.Text>
                </Space>
            ),
        },
        {
            title: "操作",
            key: "actions",
            width: 112,
            render: (_, item) => (
                <Space size={4}>
                    <Tooltip title="详情">
                        <Button type="text" size="small" icon={<EyeOutlined />} onClick={() => setDetailAsset(item)} />
                    </Tooltip>
                    <Tooltip title="编辑">
                        <Button type="text" size="small" icon={<EditOutlined />} onClick={() => setEditingAsset(item)} />
                    </Tooltip>
                    <Tooltip title="删除">
                        <Button danger type="text" size="small" icon={<DeleteOutlined />} onClick={() => setDeletingAsset(item)} />
                    </Tooltip>
                </Space>
            ),
        },
    ];

    return (
        <main style={{ padding: 24 }}>
            <Flex vertical gap={16}>
                <Card variant="borderless">
                    <Row gutter={[16, 16]} align="middle">
                        <Col xs={12} sm={6}>
                            <Statistic title="局域网团队图片总数" value={stats?.totalAssets ?? total} suffix="张" />
                        </Col>
                        <Col xs={12} sm={6}>
                            <Statistic title="精选标杆" value={stats?.featuredCount ?? 0} suffix="张" />
                        </Col>
                        <Col xs={12} sm={6}>
                            <Statistic title="托管磁盘占用" value={formatBytes(stats?.managedBytes ?? 0)} />
                        </Col>
                        <Col xs={12} sm={6}>
                            <div>
                                <Typography.Text type="secondary" style={{ fontSize: 12 }}>服务器落盘目录</Typography.Text>
                                <Typography.Paragraph copyable={{ text: assetRoot }} ellipsis style={{ margin: "6px 0 0", fontWeight: 500 }}>
                                    {assetRoot || "未配置"}
                                </Typography.Paragraph>
                            </div>
                        </Col>
                    </Row>
                </Card>

                <Card variant="borderless">
                    <Form layout="vertical">
                        <Row gutter={16} align="bottom">
                            <Col flex="300px">
                                <Form.Item label="关键词">
                                    <Input.Search
                                        value={keywordText}
                                        placeholder="搜索标题、标签、提示词或备注"
                                        allowClear
                                        enterButton={<SearchOutlined />}
                                        onSearch={() => searchAssets(keywordText)}
                                        onChange={(event) => setKeywordText(event.target.value)}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="180px">
                                <Form.Item label="分类桶">
                                    <Select
                                        value={bucket}
                                        onChange={changeBucket}
                                        options={[{ label: "全部分类桶", value: "" }, ...TEAM_ASSET_BUCKET_OPTIONS.map((opt) => ({ label: opt.label.split(" (")[0], value: opt.value }))]}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="160px">
                                <Form.Item label="质检状态">
                                    <Select
                                        value={qcStatus}
                                        onChange={changeQcStatus}
                                        options={[{ label: "全部状态", value: "" }, ...TEAM_ASSET_QC_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))]}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="200px">
                                <Form.Item label="标签">
                                    <Select
                                        mode="multiple"
                                        allowClear
                                        maxTagCount="responsive"
                                        value={tag}
                                        onChange={changeTag}
                                        options={topTags.map((item) => ({ label: `${item.name} (${item.count})`, value: item.name }))}
                                        placeholder="全部标签"
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="none">
                                <Form.Item label="仅看精选">
                                    <Switch checked={featuredOnly} onChange={changeFeaturedOnly} />
                                </Form.Item>
                            </Col>
                            <Col flex="none">
                                <Form.Item>
                                    <Space>
                                        <Button
                                            onClick={() => {
                                                setKeywordText("");
                                                resetFilters();
                                            }}
                                        >
                                            重置
                                        </Button>
                                        <Button type="primary" icon={<ReloadOutlined />} onClick={() => searchAssets(keywordText)}>
                                            查询
                                        </Button>
                                    </Space>
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Card>

                <ProTable<TeamAsset>
                    rowKey="id"
                    columns={columns}
                    dataSource={assets}
                    loading={isLoading}
                    search={false}
                    defaultSize="middle"
                    tableLayout="fixed"
                    cardProps={{ variant: "borderless" }}
                    headerTitle={
                        <Space>
                            <Typography.Text strong>局域网团队图片库（全员共享）</Typography.Text>
                            <Tag>{total} 张</Tag>
                        </Space>
                    }
                    options={{ density: true, setting: true, reload: () => void refreshAssets() }}
                    toolBarRender={() => [
                        <Button
                            key="upload"
                            type="primary"
                            icon={<UploadOutlined />}
                            onClick={() => {
                                uploadForm.setFieldsValue({ bucket: "lighting_sets", qcStatus: "raw", featured: false, projectName: "", tagText: "", annotation: "" });
                                setSelectedFiles([]);
                                setUploadOpen(true);
                            }}
                        >
                            上传图片到团队库
                        </Button>,
                    ]}
                    pagination={{
                        current: page,
                        pageSize,
                        total,
                        showSizeChanger: true,
                        pageSizeOptions: [10, 20, 50, 100],
                        showTotal: (value) => `共 ${value} 张`,
                        onChange: (nextPage, nextPageSize) => (nextPageSize !== pageSize ? changePageSize(nextPageSize) : changePage(nextPage)),
                    }}
                />
            </Flex>

            <Modal
                title="上传图片到局域网团队库"
                open={uploadOpen}
                width={620}
                onCancel={() => setUploadOpen(false)}
                onOk={() => void handleUploadSubmit()}
                okText="开始上传"
                okButtonProps={{ disabled: selectedFiles.length === 0 }}
                confirmLoading={uploading}
                destroyOnHidden
            >
                <Form form={uploadForm} layout="vertical" requiredMark={false} className="mt-3">
                    <Form.Item label="选择图片（支持多选，自动 SHA256 去重）" required>
                        <Space direction="vertical" style={{ width: "100%" }}>
                            <Button icon={<UploadOutlined />} onClick={() => fileInputRef.current?.click()}>
                                {selectedFiles.length ? `已选择 ${selectedFiles.length} 张图片（点击重新选择）` : "选择本地图片"}
                            </Button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                multiple
                                style={{ display: "none" }}
                                onChange={(e) => setSelectedFiles(Array.from(e.target.files || []))}
                            />
                            {selectedFiles.length ? (
                                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    {selectedFiles.slice(0, 5).map((f) => f.name).join("、")}
                                    {selectedFiles.length > 5 ? ` 等 ${selectedFiles.length} 张` : ""}
                                </Typography.Text>
                            ) : null}
                        </Space>
                    </Form.Item>
                    <Row gutter={12}>
                        <Col span={12}>
                            <Form.Item name="bucket" label="分类桶" rules={[{ required: true }]}>
                                <Select options={TEAM_ASSET_BUCKET_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="qcStatus" label="质检状态" rules={[{ required: true }]}>
                                <Select options={TEAM_ASSET_QC_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))} />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={12}>
                        <Col span={12}>
                            <Form.Item name="projectName" label="所属项目（可选）">
                                <Input placeholder="例如：2026春夏跑鞋KV" />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="featured" label="标记为精选标杆" valuePropName="checked">
                                <Switch />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="tagText" label="标签（逗号分隔）">
                        <Input placeholder="例如：棚拍硬光, 贴地仰拍, 跑鞋" />
                    </Form.Item>
                    <Form.Item name="annotation" label="备注说明">
                        <Input.TextArea rows={2} placeholder="记录光位、机位或复用建议" />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal title="编辑团队图片" open={Boolean(editingAsset)} width={680} onCancel={() => setEditingAsset(null)} onOk={() => void handleSaveEdit()} okText="保存" cancelText="取消" destroyOnHidden>
                <Form form={editForm} layout="vertical" requiredMark={false} className="mt-3">
                    <Form.Item name="title" label="标题" rules={[{ required: true, message: "请输入标题" }]}>
                        <Input />
                    </Form.Item>
                    <Row gutter={12}>
                        <Col span={12}>
                            <Form.Item name="bucket" label="分类桶" rules={[{ required: true }]}>
                                <Select options={TEAM_ASSET_BUCKET_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="qcStatus" label="质检状态" rules={[{ required: true }]}>
                                <Select options={TEAM_ASSET_QC_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))} />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={12}>
                        <Col span={12}>
                            <Form.Item name="projectName" label="所属项目">
                                <Input />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="featured" label="精选标杆" valuePropName="checked">
                                <Switch />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="tagText" label="标签（逗号分隔）">
                        <Input />
                    </Form.Item>
                    <Form.Item name="annotation" label="美术备注">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                    <Form.Item name="prompt" label="关联提示词">
                        <Input.TextArea rows={4} />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal title="团队图片详情" open={Boolean(detailAsset)} width={760} onCancel={() => setDetailAsset(null)} footer={<Button onClick={() => setDetailAsset(null)}>关闭</Button>}>
                {detailAsset ? (
                    <Flex vertical gap={14}>
                        <Flex gap={16} align="start">
                            <Image
                                src={detailAsset.thumbUrl || detailAsset.fileUrl}
                                alt={detailAsset.title}
                                width={160}
                                height={120}
                                style={{ objectFit: "cover", borderRadius: 8 }}
                                preview={{ src: detailAsset.fileUrl, mask: "查看原图" }}
                                fallback="/logo.svg"
                            />
                            <Flex vertical gap={8} style={{ minWidth: 0, flex: 1 }}>
                                <Typography.Title level={5} style={{ margin: 0 }}>
                                    {detailAsset.title}
                                </Typography.Title>
                                <Space wrap>
                                    <Tag>{teamAssetBucketLabel(detailAsset.bucket)}</Tag>
                                    <Tag color={teamAssetQCMeta(detailAsset.qcStatus).color}>{teamAssetQCMeta(detailAsset.qcStatus).label}</Tag>
                                    {detailAsset.featured ? <Tag color="gold">精选</Tag> : null}
                                    {(detailAsset.tags || []).map((t) => (
                                        <Tag key={t}>{t}</Tag>
                                    ))}
                                </Space>
                                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    上传者：{detailAsset.ownerName || "系统"} · 尺寸：{detailAsset.width}×{detailAsset.height} · 大小：{formatBytes(detailAsset.sizeBytes || 0)}
                                </Typography.Text>
                                <Typography.Text type="secondary" style={{ fontSize: 12 }} copyable={{ text: detailAsset.filePath }}>
                                    磁盘路径：{detailAsset.filePath}
                                </Typography.Text>
                            </Flex>
                        </Flex>
                        {detailAsset.annotation ? (
                            <Typography.Paragraph style={{ margin: 0 }}>{detailAsset.annotation}</Typography.Paragraph>
                        ) : null}
                        {detailAsset.prompt ? (
                            <>
                                <Input.TextArea value={detailAsset.prompt} rows={5} readOnly />
                                <Button icon={<CopyOutlined />} onClick={() => copyText(detailAsset.prompt, "已复制提示词")}>
                                    复制提示词
                                </Button>
                            </>
                        ) : null}
                    </Flex>
                ) : null}
            </Modal>

            <Modal
                title="删除团队图片"
                open={Boolean(deletingAsset)}
                onCancel={() => setDeletingAsset(null)}
                onOk={async () => {
                    if (!deletingAsset) return;
                    await deleteAsset(deletingAsset.id);
                    setDeletingAsset(null);
                }}
                okText="删除"
                okButtonProps={{ danger: true }}
                cancelText="取消"
            >
                确定删除「{deletingAsset?.title}」吗？删除后会从局域网团队图片库中移除（托管图片文件也会同步清理）。
            </Modal>
        </main>
    );
}
