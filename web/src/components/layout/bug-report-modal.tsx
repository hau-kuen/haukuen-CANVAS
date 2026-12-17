"use client";

import { useCallback, useEffect, useState } from "react";
import { App, Button, Collapse, Input, Modal, Select, Switch, Tag } from "antd";
import { Bug, Copy, Download, Mail, RefreshCw, Send } from "lucide-react";

import { useCopyText } from "@/hooks/use-copy-text";
import { formatClientBugMarkdown, runClientSelfCheck, type ClientSelfCheckResult } from "@/lib/bug-diagnostics";
import { submitBugReport } from "@/services/api/bug-report";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasAgentState, CanvasNodeData } from "@/app/(user)/canvas/types";

const BUG_CATEGORIES = [
    { label: "画布 / 生图异常", value: "canvas" },
    { label: "Agent 对话 / 工具异常", value: "agent" },
    { label: "模型渠道 / 接口报错", value: "model" },
    { label: "界面卡顿 / 崩溃", value: "ui" },
    { label: "其他问题", value: "other" },
];

export function BugReportModal({
    open,
    onClose,
    projectId,
    projectTitle,
    nodes,
    agentState,
}: {
    open: boolean;
    onClose: () => void;
    projectId?: string;
    projectTitle?: string;
    nodes?: CanvasNodeData[];
    agentState?: CanvasAgentState;
}) {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const effectiveConfig = useEffectiveConfig();
    const token = useUserStore((state) => state.token);
    const user = useUserStore((state) => state.user);

    const [category, setCategory] = useState("canvas");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [contact, setContact] = useState("");
    const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
    const [checking, setChecking] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [check, setCheck] = useState<ClientSelfCheckResult | null>(null);

    const performCheck = useCallback(async () => {
        setChecking(true);
        try {
            const result = await runClientSelfCheck({
                token: token || undefined,
                config: effectiveConfig,
                projectId,
                projectTitle,
                nodes,
                agentState,
            });
            setCheck(result);
        } finally {
            setChecking(false);
        }
    }, [agentState, effectiveConfig, nodes, projectId, projectTitle, token]);

    useEffect(() => {
        if (!open) return;
        if (!contact && (user?.displayName || user?.username)) {
            setContact(user.displayName || user.username || "");
        }
        void performCheck();
    }, [open]);

    const markdownReport = formatClientBugMarkdown({
        category,
        title: title.trim(),
        description: description.trim(),
        contact: contact.trim(),
        check: includeDiagnostics ? check : null,
    });

    const handleSubmit = async () => {
        const desc = description.trim();
        if (!desc) {
            message.warning("请先简单描述一下你遇到的 BUG 现象");
            return;
        }
        setSubmitting(true);
        try {
            const record = await submitBugReport({
                category,
                title: title.trim(),
                description: desc,
                contact: contact.trim(),
                diagnosis: includeDiagnostics ? check?.diagnosisSummary || "" : "",
                diagnosticsJson: includeDiagnostics && check ? JSON.stringify(check) : "",
                pageUrl: check?.pageUrl || (typeof window !== "undefined" ? window.location.href : ""),
            }, token || undefined);
            const notifyHint = record.notifyStatus.includes("sent")
                ? "，并已自动通知开发"
                : "（已落库留底；也可顺手复制/发邮件给开发）";
            message.success(`已提交 BUG 报告 ${record.id}${notifyHint}`);
            setTitle("");
            setDescription("");
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "提交失败，可点击下方复制或下载报告发给开发");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDownloadJson = () => {
        const payload = {
            category,
            title: title.trim(),
            description: description.trim(),
            contact: contact.trim(),
            diagnostics: includeDiagnostics ? check : null,
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `haukuen-bug-report-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
        a.click();
        URL.revokeObjectURL(url);
        message.success("诊断报告已下载");
    };

    const handleOpenMailto = () => {
        const to = check?.server?.reportEmail || "";
        const subject = encodeURIComponent(`[Haukuen CANVAS BUG] ${title.trim() || description.trim().slice(0, 36) || "问题反馈"}`);
        const body = encodeURIComponent(markdownReport.slice(0, 1800));
        window.open(`mailto:${to}?subject=${subject}&body=${body}`, "_blank");
    };

    const issueCount = (check?.canvas.errorNodes.length || 0) + (check?.canvas.stuckLoadingNodes.length || 0) + (check?.clientErrors.length || 0) + (check?.server?.recentServerErrors?.length || 0);

    return (
        <Modal
            title={
                <div className="flex items-center gap-2">
                    <Bug className="size-4 text-rose-500" />
                    <span>一键报错与程序自检</span>
                </div>
            }
            open={open}
            onCancel={onClose}
            width={620}
            centered
            footer={null}
            destroyOnHidden
        >
            <div className="space-y-4 pt-1">
                <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-medium">程序自检状态：</span>
                            {checking ? (
                                <Tag color="processing">自检中...</Tag>
                            ) : (
                                <>
                                    <Tag color={check?.server?.serverOk ? "success" : "error"}>{check?.server?.serverOk ? `后端正常 (${check.server.appVersion})` : "后端无响应"}</Tag>
                                    <Tag color={issueCount > 0 ? "warning" : "default"}>定位异常 {issueCount} 项</Tag>
                                    {check?.server?.channels.webhook ? <Tag color="blue">已配群机器人推送</Tag> : null}
                                    {check?.server?.channels.smtp ? <Tag color="cyan">已配邮件自动回传</Tag> : null}
                                </>
                            )}
                        </div>
                        <Button size="small" type="text" icon={<RefreshCw className={`size-3.5 ${checking ? "animate-spin" : ""}`} />} onClick={() => void performCheck()} disabled={checking}>
                            重新自检
                        </Button>
                    </div>
                    {check ? (
                        <pre className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/5 p-2.5 text-xs leading-5 dark:bg-white/5">
                            {check.diagnosisSummary}
                        </pre>
                    ) : null}
                    <div className="mt-2 flex items-center justify-between text-xs opacity-75">
                        <span>自动附带脱敏诊断数据（绝不包含 API Key、Token 或原图）</span>
                        <Switch size="small" checked={includeDiagnostics} onChange={setIncludeDiagnostics} />
                    </div>
                    {check && includeDiagnostics ? (
                        <Collapse
                            size="small"
                            ghost
                            className="mt-1"
                            items={[
                                {
                                    key: "detail",
                                    label: <span className="text-xs opacity-70">查看脱敏自检详情（节点 {check.canvas.nodeCount} / 前端异常 {check.clientErrors.length} / 后端报错 {check.server?.recentServerErrors?.length || 0}）</span>,
                                    children: (
                                        <pre className="max-h-40 overflow-auto rounded-lg bg-black/5 p-2 text-[11px] leading-4 dark:bg-white/5">
                                            {JSON.stringify(check, null, 2)}
                                        </pre>
                                    ),
                                },
                            ]}
                        />
                    ) : null}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                        <div className="mb-1 text-xs font-medium opacity-75">问题分类</div>
                        <Select className="w-full" value={category} options={BUG_CATEGORIES} onChange={setCategory} />
                    </div>
                    <div>
                        <div className="mb-1 text-xs font-medium opacity-75">你的名字 / 联系方式（选填）</div>
                        <Input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="方便开发跟进联系" maxLength={80} />
                    </div>
                </div>

                <div>
                    <div className="mb-1 text-xs font-medium opacity-75">一句话标题（选填）</div>
                    <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：换装节点一直转圈 / Agent 切图报错" maxLength={100} />
                </div>

                <div>
                    <div className="mb-1 text-xs font-medium opacity-75">BUG 现象与复现步骤（必填）</div>
                    <Input.TextArea
                        rows={4}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="描述你点了什么、看到了什么异常，以及期望结果..."
                        maxLength={2000}
                    />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="small" icon={<Copy className="size-3.5" />} onClick={() => copyText(markdownReport, "诊断报告已复制，可直接发给开发")}>
                            复制报告
                        </Button>
                        <Button size="small" icon={<Download className="size-3.5" />} onClick={handleDownloadJson}>
                            下载 JSON
                        </Button>
                        <Button size="small" icon={<Mail className="size-3.5" />} onClick={handleOpenMailto}>
                            发邮件
                        </Button>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button type="primary" icon={<Send className="size-3.5" />} loading={submitting} onClick={() => void handleSubmit()}>
                            一键提交给开发
                        </Button>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
