"use client";

export type BugReportServerErrorItem = {
    id: string;
    endpoint: string;
    method: string;
    model: string;
    status: number;
    durationMs: number;
    error: string;
    createdAt: string;
};

export type BugReportDiagnosticsResponse = {
    serverOk: boolean;
    dbOk: boolean;
    appVersion: string;
    recentServerErrors: BugReportServerErrorItem[];
    reportEmail: string;
    channels: {
        smtp: boolean;
        webhook: boolean;
    };
};

export type SubmitBugReportPayload = {
    category: string;
    title?: string;
    description: string;
    contact?: string;
    diagnosis?: string;
    diagnosticsJson?: string;
    pageUrl?: string;
};

import { apiDelete, apiGet, apiPatch, apiPost, compactApiParams } from "@/services/api/request";

export type BugReportStatus = "open" | "in_progress" | "resolved" | "closed";

export const BUG_STATUS_OPTIONS: Array<{ value: BugReportStatus; label: string; color: string }> = [
    { value: "open", label: "待处理", color: "error" },
    { value: "in_progress", label: "处理中", color: "processing" },
    { value: "resolved", label: "已解决", color: "success" },
    { value: "closed", label: "已关闭", color: "default" },
];

export const BUG_CATEGORY_LABELS: Record<string, string> = {
    canvas: "画布 / 生图异常",
    agent: "Agent 对话 / 工具异常",
    model: "模型渠道 / 接口报错",
    ui: "界面卡顿 / 崩溃",
    other: "其他问题",
    general: "常规反馈",
};

export function bugStatusMeta(status?: string) {
    return BUG_STATUS_OPTIONS.find((item) => item.value === status) || { value: "open" as BugReportStatus, label: status || "待处理", color: "default" };
}

export function bugCategoryLabel(category?: string) {
    return (category && BUG_CATEGORY_LABELS[category]) || category || "其他问题";
}

export type BugReportRecord = {
    id: string;
    userId?: string;
    userDisplayName?: string;
    contact?: string;
    title: string;
    category: string;
    description: string;
    diagnosis?: string;
    diagnosticsJson?: string;
    pageUrl?: string;
    notifyStatus: string;
    status: BugReportStatus | string;
    adminReply?: string;
    repliedBy?: string;
    repliedAt?: string;
    appVersion: string;
    createdAt: string;
    updatedAt?: string;
};

export type BugReportListResponse = {
    items: BugReportRecord[];
    total: number;
    openCount: number;
};

export type BugReportAITriagePayload = {
    instruction?: string;
    model?: string;
    channelId?: string;
    preferRule?: boolean;
};

export type BugReportAITriageResult = {
    mode: "llm" | "rule" | string;
    model: string;
    channelName: string;
    fallbackNotice?: string;
    rootCause: string;
    category: string;
    severity: "low" | "medium" | "high" | "critical" | string;
    confidence: "high" | "medium" | "low" | string;
    evidence: string[];
    devActions: string[];
    suggestedStatus: BugReportStatus;
    suggestedReply: string;
    evidenceMarkdown?: string;
    checkedSignals: {
        aiLogCount: number;
        failedAiLogCount: number;
        canvasTaskCount: number;
        failedCanvasTaskCount: number;
        relatedTicketCount: number;
        hasUserConfig: boolean;
        hasChangelogContext: boolean;
    };
};

export async function fetchBugReportDiagnostics(token?: string): Promise<BugReportDiagnosticsResponse | null> {
    try {
        const res = await fetch("/api/bug-reports/diagnostics", {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { code?: number; data?: BugReportDiagnosticsResponse };
        return json.code === 0 && json.data ? json.data : null;
    } catch {
        return null;
    }
}

export async function submitBugReport(payload: SubmitBugReportPayload, token?: string): Promise<BugReportRecord> {
    const res = await fetch("/api/bug-reports", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { code?: number; data?: BugReportRecord; msg?: string };
    if (!res.ok || json.code !== 0 || !json.data) {
        throw new Error(json.msg || `提交失败（HTTP ${res.status}）`);
    }
    return json.data;
}

export async function fetchMyBugReports(token: string, params: { page?: number; pageSize?: number } = {}) {
    return apiGet<BugReportListResponse>("/api/v1/bug-reports/mine", compactApiParams({ page: params.page, pageSize: params.pageSize }), token);
}

export async function fetchAdminBugReports(
    token: string,
    params: { keyword?: string; category?: string; status?: string; page?: number; pageSize?: number } = {},
) {
    return apiGet<BugReportListResponse>(
        "/api/admin/bug-reports",
        compactApiParams({
            keyword: params.keyword,
            category: params.category,
            status: params.status,
            page: params.page,
            pageSize: params.pageSize,
        }),
        token,
    );
}

export async function updateAdminBugReport(
    token: string,
    id: string,
    patch: { status?: BugReportStatus; adminReply?: string },
) {
    return apiPatch<BugReportRecord>(`/api/admin/bug-reports/${encodeURIComponent(id)}`, patch, token);
}

export async function deleteAdminBugReport(token: string, id: string) {
    return apiDelete<{ deleted: boolean }>(`/api/admin/bug-reports/${encodeURIComponent(id)}`, token);
}

export async function triageAdminBugReport(token: string, id: string, payload: BugReportAITriagePayload = {}) {
    return apiPost<BugReportAITriageResult>(`/api/admin/bug-reports/${encodeURIComponent(id)}/ai-triage`, payload, token);
}
