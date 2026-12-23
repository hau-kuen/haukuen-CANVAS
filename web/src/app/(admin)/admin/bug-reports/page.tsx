"use client";

import { CheckOutlined, CopyOutlined, DeleteOutlined, MessageOutlined, ReloadOutlined, RobotOutlined, SearchOutlined } from "@ant-design/icons";
import { ProTable, type ProColumns } from "@ant-design/pro-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Col, Collapse, Descriptions, Flex, Form, Input, Modal, Row, Select, Space, Tag, Tooltip, Typography } from "antd";
import { useEffect, useState } from "react";

import { useCopyText } from "@/hooks/use-copy-text";
import {
    BUG_CATEGORY_LABELS,
    BUG_STATUS_OPTIONS,
    bugCategoryLabel,
    bugStatusMeta,
    deleteAdminBugReport,
    fetchAdminBugReports,
    triageAdminBugReport,
    updateAdminBugReport,
    type BugReportAITriageResult,
    type BugReportRecord,
    type BugReportStatus,
} from "@/services/api/bug-report";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

const categoryOptions = [
    { label: "全部分类", value: "" },
    ...Object.entries(BUG_CATEGORY_LABELS).map(([value, label]) => ({ value, label })),
];

const statusFilterOptions = [
    { label: "全部状态", value: "" },
    ...BUG_STATUS_OPTIONS.map((item) => ({ label: item.label, value: item.value })),
];

const SEVERITY_META: Record<string, { label: string; color: string }> = {
    critical: { label: "严重", color: "error" },
    high: { label: "高优", color: "volcano" },
    medium: { label: "中等", color: "warning" },
    low: { label: "低优", color: "default" },
};

const CONFIDENCE_LABEL: Record<string, string> = {
    high: "高置信度",
    medium: "中置信度",
    low: "低置信度",
};

function formatTriageReportText(ticket: BugReportRecord, triage: BugReportAITriageResult) {
    const lines = [
        `【AI 工单排查报告】${ticket.title}（${ticket.id}）`,
        `- 归因：${triage.category} | 严重度：${SEVERITY_META[triage.severity]?.label || triage.severity} | ${CONFIDENCE_LABEL[triage.confidence] || triage.confidence}`,
        `- 排查模型：${triage.model}（${triage.channelName}）`,
        `- 根因结论：${triage.rootCause}`,
    ];
    if (triage.evidence.length) {
        lines.push("", "关键证据：");
        triage.evidence.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
    }
    if (triage.devActions.length) {
        lines.push("", "开发 / 运维建议：");
        triage.devActions.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
    }
    if (triage.suggestedReply) {
        lines.push("", "建议回复：", triage.suggestedReply);
    }
    return lines.join("\n");
}

export default function AdminBugReportsPage() {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const queryClient = useQueryClient();
    const token = useUserStore((state) => state.token);
    const textModel = useConfigStore((state) => state.config.textModel);
    const textChannelId = useConfigStore((state) => state.config.textChannelId);
    const [keyword, setKeyword] = useState("");
    const [keywordText, setKeywordText] = useState("");
    const [status, setStatus] = useState("");
    const [category, setCategory] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [activeTicket, setActiveTicket] = useState<BugReportRecord | null>(null);
    const [deletingTicket, setDeletingTicket] = useState<BugReportRecord | null>(null);
    const [triageInstruction, setTriageInstruction] = useState("");
    const [triageResult, setTriageResult] = useState<BugReportAITriageResult | null>(null);
    const [triageError, setTriageError] = useState("");
    const [replyForm] = Form.useForm<{ status: BugReportStatus; adminReply: string }>();

    const listQuery = useQuery({
        queryKey: ["admin", "bug-reports", token, keyword, status, category, page, pageSize],
        queryFn: () => fetchAdminBugReports(token, { keyword, status, category, page, pageSize }),
        enabled: Boolean(token),
        retry: false,
    });

    const invalidateAll = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["admin", "bug-reports"] }),
            queryClient.invalidateQueries({ queryKey: ["admin", "bug-reports-open-count"] }),
            queryClient.invalidateQueries({ queryKey: ["my-bug-reports"] }),
        ]);
    };

    const updateMutation = useMutation({
        mutationFn: (payload: { id: string; status: BugReportStatus; adminReply: string }) =>
            updateAdminBugReport(token, payload.id, { status: payload.status, adminReply: payload.adminReply }),
        onSuccess: async () => {
            await invalidateAll();
            message.success("工单状态与回复已保存，用户端可实时查看");
            setActiveTicket(null);
        },
        onError: (error) => {
            message.error(error instanceof Error ? error.message : "保存失败");
        },
    });

    const deleteMutation = useMutation({
        mutationFn: (id: string) => deleteAdminBugReport(token, id),
        onSuccess: async () => {
            await invalidateAll();
            message.success("工单已删除");
            setDeletingTicket(null);
        },
        onError: (error) => {
            message.error(error instanceof Error ? error.message : "删除失败");
        },
    });

    const triageMutation = useMutation({
        mutationFn: (payload: { id: string; instruction: string }) =>
            triageAdminBugReport(token, payload.id, {
                instruction: payload.instruction.trim() || undefined,
                model: textModel || undefined,
                channelId: textChannelId || undefined,
            }),
        onSuccess: (result) => {
            setTriageError("");
            setTriageResult(result);
            const modeLabel = result.mode === "rule" ? "内置规则引擎（免 API）" : `AI 模型 ${result.model}`;
            message.success(`排查完成（${modeLabel} · 核查 ${result.checkedSignals.aiLogCount} 条 AI 日志、${result.checkedSignals.canvasTaskCount} 条画布任务）`);
        },
        onError: (error) => {
            const msg = error instanceof Error ? error.message : "AI 排查失败";
            setTriageError(msg);
            message.error(msg);
        },
    });

    useEffect(() => {
        setTriageResult(null);
        setTriageError("");
        setTriageInstruction("");
        if (!activeTicket) return;
        replyForm.setFieldsValue({
            status: (activeTicket.status as BugReportStatus) || "open",
            adminReply: activeTicket.adminReply || "",
        });
    }, [activeTicket, replyForm]);

    const handleApplyTriageDraft = () => {
        if (!triageResult) return;
        replyForm.setFieldsValue({
            status: triageResult.suggestedStatus || "in_progress",
            adminReply: triageResult.suggestedReply || replyForm.getFieldValue("adminReply") || "",
        });
        message.success("已填入 AI 建议状态与回复草稿，确认后点击保存即可生效");
    };

    const handleSaveReply = async () => {
        if (!activeTicket) return;
        const values = await replyForm.validateFields();
        await updateMutation.mutateAsync({
            id: activeTicket.id,
            status: values.status,
            adminReply: values.adminReply || "",
        });
    };

    const columns: ProColumns<BugReportRecord>[] = [
        {
            title: "工单 / 描述",
            dataIndex: "title",
            width: 320,
            render: (_, item) => (
                <div style={{ minWidth: 0 }}>
                    <Typography.Link strong ellipsis style={{ maxWidth: 300, display: "block" }} onClick={() => setActiveTicket(item)}>
                        {item.title || "未命名反馈"}
                    </Typography.Link>
                    <Typography.Text type="secondary" ellipsis style={{ maxWidth: 300, display: "block", fontSize: 12 }}>
                        {item.description}
                    </Typography.Text>
                </div>
            ),
        },
        {
            title: "提交人",
            dataIndex: "userDisplayName",
            width: 140,
            render: (_, item) => (
                <Space direction="vertical" size={0}>
                    <Typography.Text style={{ fontSize: 13 }}>{item.userDisplayName || "未登录用户"}</Typography.Text>
                    {item.contact ? (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {item.contact}
                        </Typography.Text>
                    ) : null}
                </Space>
            ),
        },
        {
            title: "分类",
            dataIndex: "category",
            width: 130,
            render: (_, item) => <Tag>{bugCategoryLabel(item.category)}</Tag>,
        },
        {
            title: "状态",
            dataIndex: "status",
            width: 100,
            render: (_, item) => {
                const meta = bugStatusMeta(item.status);
                return <Tag color={meta.color}>{meta.label}</Tag>;
            },
        },
        {
            title: "回复情况",
            dataIndex: "adminReply",
            width: 200,
            render: (_, item) =>
                item.adminReply ? (
                    <Typography.Text ellipsis style={{ maxWidth: 185, display: "block", fontSize: 12 }}>
                        {item.adminReply}
                    </Typography.Text>
                ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        未回复
                    </Typography.Text>
                ),
        },
        {
            title: "提交时间",
            dataIndex: "createdAt",
            width: 170,
            render: (_, item) => (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {item.createdAt ? new Date(item.createdAt).toLocaleString("zh-CN") : "-"}
                </Typography.Text>
            ),
        },
        {
            title: "操作",
            key: "actions",
            width: 110,
            render: (_, item) => (
                <Space size={4}>
                    <Tooltip title="处理与回复">
                        <Button type="link" size="small" icon={<MessageOutlined />} onClick={() => setActiveTicket(item)}>
                            处理
                        </Button>
                    </Tooltip>
                    <Tooltip title="删除">
                        <Button danger type="text" size="small" icon={<DeleteOutlined />} onClick={() => setDeletingTicket(item)} />
                    </Tooltip>
                </Space>
            ),
        },
    ];

    const data = listQuery.data;

    return (
        <main style={{ padding: 24 }}>
            <Flex vertical gap={16}>
                <Card variant="borderless">
                    <Form layout="vertical">
                        <Row gutter={16} align="bottom">
                            <Col flex="320px">
                                <Form.Item label="关键词">
                                    <Input.Search
                                        value={keywordText}
                                        placeholder="搜索标题、描述、提交人或回复"
                                        allowClear
                                        enterButton={<SearchOutlined />}
                                        onChange={(e) => setKeywordText(e.target.value)}
                                        onSearch={() => {
                                            setPage(1);
                                            setKeyword(keywordText);
                                        }}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="160px">
                                <Form.Item label="工单状态">
                                    <Select
                                        value={status}
                                        options={statusFilterOptions}
                                        onChange={(value) => {
                                            setPage(1);
                                            setStatus(value);
                                        }}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="180px">
                                <Form.Item label="问题分类">
                                    <Select
                                        value={category}
                                        options={categoryOptions}
                                        onChange={(value) => {
                                            setPage(1);
                                            setCategory(value);
                                        }}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="none">
                                <Form.Item>
                                    <Space>
                                        <Button
                                            onClick={() => {
                                                setKeyword("");
                                                setKeywordText("");
                                                setStatus("");
                                                setCategory("");
                                                setPage(1);
                                            }}
                                        >
                                            重置
                                        </Button>
                                        <Button type="primary" icon={<ReloadOutlined />} onClick={() => void listQuery.refetch()}>
                                            刷新
                                        </Button>
                                    </Space>
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Card>

                <ProTable<BugReportRecord>
                    rowKey="id"
                    columns={columns}
                    dataSource={data?.items || []}
                    loading={listQuery.isFetching || updateMutation.isPending || deleteMutation.isPending}
                    search={false}
                    defaultSize="middle"
                    tableLayout="fixed"
                    cardProps={{ variant: "borderless" }}
                    headerTitle={
                        <Space>
                            <Typography.Text strong>用户反馈与 BUG 工单</Typography.Text>
                            <Tag>{data?.total || 0} 条</Tag>
                            {(data?.openCount || 0) > 0 ? <Tag color="error">待跟进 {data?.openCount} 条</Tag> : <Tag color="success">已全部清零</Tag>}
                        </Space>
                    }
                    options={{ density: true, setting: true, reload: () => void listQuery.refetch() }}
                    pagination={{
                        current: page,
                        pageSize,
                        total: data?.total || 0,
                        showSizeChanger: true,
                        pageSizeOptions: [10, 20, 50],
                        showTotal: (value) => `共 ${value} 条`,
                        onChange: (nextPage, nextPageSize) => {
                            setPage(nextPageSize !== pageSize ? 1 : nextPage);
                            setPageSize(nextPageSize);
                        },
                    }}
                />
            </Flex>

            <Modal
                title={`处理工单 · ${activeTicket?.title || ""}`}
                open={Boolean(activeTicket)}
                width={760}
                onCancel={() => setActiveTicket(null)}
                onOk={() => void handleSaveReply()}
                okText="保存处理与回复"
                cancelText="取消"
                confirmLoading={updateMutation.isPending}
                destroyOnHidden
            >
                {activeTicket ? (
                    <Flex vertical gap={14} style={{ marginTop: 8 }}>
                        <Descriptions size="small" column={2} bordered>
                            <Descriptions.Item label="工单编号">{activeTicket.id}</Descriptions.Item>
                            <Descriptions.Item label="提交人">
                                {activeTicket.userDisplayName || "未登录用户"}
                                {activeTicket.contact ? `（${activeTicket.contact}）` : ""}
                            </Descriptions.Item>
                            <Descriptions.Item label="问题分类">{bugCategoryLabel(activeTicket.category)}</Descriptions.Item>
                            <Descriptions.Item label="提交时间">
                                {activeTicket.createdAt ? new Date(activeTicket.createdAt).toLocaleString("zh-CN") : "-"}
                            </Descriptions.Item>
                            <Descriptions.Item label="所在页面" span={2}>
                                <Typography.Text copyable={Boolean(activeTicket.pageUrl)}>{activeTicket.pageUrl || "-"}</Typography.Text>
                            </Descriptions.Item>
                        </Descriptions>

                        <div>
                            <Typography.Text strong>用户描述</Typography.Text>
                            <div style={{ marginTop: 6, padding: 12, borderRadius: 8, background: "rgba(127,127,127,0.08)", whiteSpace: "pre-wrap" }}>
                                {activeTicket.description}
                            </div>
                        </div>

                        {activeTicket.diagnosis ? (
                            <div>
                                <Flex justify="space-between" align="center">
                                    <Typography.Text strong>程序自动诊断摘要</Typography.Text>
                                    <Button
                                        size="small"
                                        type="text"
                                        icon={<CopyOutlined />}
                                        onClick={() => copyText(activeTicket.diagnosis || "", "已复制诊断摘要")}
                                    >
                                        复制诊断
                                    </Button>
                                </Flex>
                                <pre style={{ marginTop: 6, maxHeight: 160, overflow: "auto", padding: 10, borderRadius: 8, background: "rgba(127,127,127,0.08)", fontSize: 12, whiteSpace: "pre-wrap" }}>
                                    {activeTicket.diagnosis}
                                </pre>
                            </div>
                        ) : null}

                        {activeTicket.diagnosticsJson ? (
                            <Collapse
                                size="small"
                                items={[
                                    {
                                        key: "json",
                                        label: "展开完整脱敏诊断 JSON",
                                        children: (
                                            <pre style={{ maxHeight: 220, overflow: "auto", fontSize: 11, margin: 0 }}>
                                                {activeTicket.diagnosticsJson}
                                            </pre>
                                        ),
                                    },
                                ]}
                            />
                        ) : null}

                        <Card
                            size="small"
                            title={
                                <Space size={6}>
                                    <RobotOutlined />
                                    <span>智能排查与回复助手</span>
                                </Space>
                            }
                            extra={
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={<RobotOutlined />}
                                    loading={triageMutation.isPending}
                                    onClick={() => void triageMutation.mutateAsync({ id: activeTicket.id, instruction: triageInstruction })}
                                >
                                    {triageResult ? "重新排查" : "一键智能排查并生成回复"}
                                </Button>
                            }
                        >
                            <Flex vertical gap={10}>
                                <Input
                                    value={triageInstruction}
                                    placeholder="可选：补充排查方向（例如：重点对比 grsai 文生图与图生图日志，或确认是否只需强刷升级）"
                                    disabled={triageMutation.isPending}
                                    allowClear
                                    onChange={(e) => setTriageInstruction(e.target.value)}
                                    onPressEnter={() => {
                                        if (!triageMutation.isPending) {
                                            void triageMutation.mutateAsync({ id: activeTicket.id, instruction: triageInstruction });
                                        }
                                    }}
                                />

                                {triageError ? <Alert type="error" showIcon message={triageError} /> : null}

                                {triageResult ? (
                                    <Flex vertical gap={10}>
                                        {triageResult.fallbackNotice ? (
                                            <Alert type="info" showIcon message={triageResult.fallbackNotice} />
                                        ) : null}

                                        <Space wrap size={[6, 6]}>
                                            <Tag color={triageResult.mode === "rule" ? "cyan" : "purple"}>
                                                {triageResult.mode === "rule" ? "内置规则引擎（免 API）" : "AI 大模型深度排查"}
                                            </Tag>
                                            <Tag color="blue">{triageResult.category}</Tag>
                                            <Tag color={SEVERITY_META[triageResult.severity]?.color || "default"}>
                                                {SEVERITY_META[triageResult.severity]?.label || triageResult.severity}
                                            </Tag>
                                            <Tag>{CONFIDENCE_LABEL[triageResult.confidence] || triageResult.confidence}</Tag>
                                            <Tag>建议状态：{bugStatusMeta(triageResult.suggestedStatus).label}</Tag>
                                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                                {triageResult.model} · {triageResult.channelName} · 核查 AI 日志 {triageResult.checkedSignals.aiLogCount} 条（失败 {triageResult.checkedSignals.failedAiLogCount}）、画布任务 {triageResult.checkedSignals.canvasTaskCount} 条
                                            </Typography.Text>
                                        </Space>

                                        <div style={{ padding: 10, borderRadius: 8, background: "rgba(127,127,127,0.08)" }}>
                                            <Typography.Text strong>根因判断</Typography.Text>
                                            <div style={{ marginTop: 4, whiteSpace: "pre-wrap", fontSize: 13 }}>{triageResult.rootCause}</div>
                                        </div>

                                        {triageResult.evidence.length > 0 ? (
                                            <div>
                                                <Typography.Text strong style={{ fontSize: 12 }}>关键证据</Typography.Text>
                                                <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12 }}>
                                                    {triageResult.evidence.map((item, idx) => (
                                                        <li key={idx}>{item}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        ) : null}

                                        {triageResult.devActions.length > 0 ? (
                                            <div>
                                                <Typography.Text strong style={{ fontSize: 12 }}>开发 / 运维建议</Typography.Text>
                                                <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12 }}>
                                                    {triageResult.devActions.map((item, idx) => (
                                                        <li key={idx}>{item}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        ) : null}

                                        {triageResult.suggestedReply ? (
                                            <div style={{ padding: 10, borderRadius: 8, border: "1px dashed rgba(127,127,127,0.35)" }}>
                                                <Typography.Text strong style={{ fontSize: 12 }}>建议回复草稿</Typography.Text>
                                                <div style={{ marginTop: 4, whiteSpace: "pre-wrap", fontSize: 13 }}>{triageResult.suggestedReply}</div>
                                            </div>
                                        ) : null}

                                        <Space wrap>
                                            <Button size="small" type="primary" icon={<CheckOutlined />} onClick={handleApplyTriageDraft}>
                                                填入回复框与建议状态
                                            </Button>
                                            <Button
                                                size="small"
                                                icon={<CopyOutlined />}
                                                onClick={() => copyText(formatTriageReportText(activeTicket, triageResult), "已复制排查报告")}
                                            >
                                                复制排查报告
                                            </Button>
                                            {triageResult.evidenceMarkdown ? (
                                                <Button
                                                    size="small"
                                                    icon={<CopyOutlined />}
                                                    onClick={() => copyText(triageResult.evidenceMarkdown || "", "已复制脱敏取证包，可直接发给外部 AI 分析")}
                                                >
                                                    复制脱敏取证包（发外部 AI）
                                                </Button>
                                            ) : null}
                                        </Space>
                                    </Flex>
                                ) : (
                                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                        无需额外配置 AI API 即可使用：默认自动结合后端真实 AI 日志、画布任务、脱敏渠道配置与近期变更记录完成排查并生成回复草稿；若已配置文本模型则自动升级为大模型深度分析。
                                    </Typography.Text>
                                )}
                            </Flex>
                        </Card>

                        <Form form={replyForm} layout="vertical" requiredMark={false}>
                            <Form.Item name="status" label="工单状态" rules={[{ required: true }]}>
                                <Select options={BUG_STATUS_OPTIONS.map((item) => ({ label: item.label, value: item.value }))} />
                            </Form.Item>
                            <Form.Item name="adminReply" label="给用户的处理回复（用户可在「我的反馈」中看到）">
                                <Input.TextArea rows={4} placeholder="写明处理结果、临时绕过方式或已修复版本号..." maxLength={2000} />
                            </Form.Item>
                        </Form>
                    </Flex>
                ) : null}
            </Modal>

            <Modal
                title="删除工单"
                open={Boolean(deletingTicket)}
                onCancel={() => setDeletingTicket(null)}
                onOk={() => deletingTicket && void deleteMutation.mutateAsync(deletingTicket.id)}
                okText="删除"
                okButtonProps={{ danger: true, loading: deleteMutation.isPending }}
                cancelText="取消"
            >
                确定删除工单「{deletingTicket?.title}」吗？
            </Modal>
        </main>
    );
}
