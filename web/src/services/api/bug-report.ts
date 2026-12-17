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

export type BugReportRecord = {
    id: string;
    title: string;
    category: string;
    notifyStatus: string;
    appVersion: string;
    createdAt: string;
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
