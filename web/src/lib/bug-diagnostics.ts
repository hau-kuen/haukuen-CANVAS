"use client";

import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasAgentState, CanvasNodeData } from "@/app/(user)/canvas/types";
import { fetchBugReportDiagnostics, type BugReportDiagnosticsResponse } from "@/services/api/bug-report";

export type CapturedClientError = {
    at: string;
    kind: "error" | "rejection" | "network";
    message: string;
    source?: string;
    status?: number;
    stack?: string;
};

export type ClientSelfCheckResult = {
    checkedAt: string;
    pageUrl: string;
    userAgent: string;
    server: BugReportDiagnosticsResponse | null;
    canvas: {
        projectId?: string;
        projectTitle?: string;
        nodeCount: number;
        pinnedCount: number;
        errorNodes: Array<{ id: string; type: string; title: string; model?: string; error: string }>;
        stuckLoadingNodes: Array<{ id: string; type: string; title: string; model?: string; elapsedSec: number }>;
        agentPhase?: string;
    };
    configHealth: {
        channelMode: string;
        textModel: string;
        imageModel: string;
        videoModel: string;
        localChannelCount: number;
        warnings: string[];
    };
    clientErrors: CapturedClientError[];
    findings: string[];
    diagnosisSummary: string;
};

const MAX_CAPTURED_ERRORS = 40;
const capturedErrors: CapturedClientError[] = [];
let installed = false;

const SECRET_BEARER_RE = /\bBearer\s+[A-Za-z0-9._\-]{8,}/gi;
const SECRET_KEY_RE = /\b(?:sk|rk|pk|ghp|gho|xoxb|xoxp)-[A-Za-z0-9_\-]{12,}\b/g;

export function sanitizeDiagnosticText(value: unknown, maxLength = 500): string {
    const raw = typeof value === "string" ? value : value instanceof Error ? value.message : String(value ?? "");
    const clean = raw
        .replace(SECRET_BEARER_RE, "Bearer [REDACTED]")
        .replace(SECRET_KEY_RE, "[REDACTED_KEY]")
        .replace(/([?&](?:key|api_key|apikey|token|sig|auth)=)[^&\s]+/gi, "$1[REDACTED]")
        .trim();
    return clean.length > maxLength ? `${clean.slice(0, maxLength)}...` : clean;
}

function pushCapturedError(entry: CapturedClientError) {
    capturedErrors.push(entry);
    if (capturedErrors.length > MAX_CAPTURED_ERRORS) capturedErrors.splice(0, capturedErrors.length - MAX_CAPTURED_ERRORS);
}

export function getCapturedClientErrors(): CapturedClientError[] {
    return [...capturedErrors];
}

export function recordClientDiagnosticError(kind: CapturedClientError["kind"], message: string, extra?: Partial<CapturedClientError>) {
    pushCapturedError({
        at: new Date().toISOString(),
        kind,
        message: sanitizeDiagnosticText(message, 400),
        source: extra?.source ? sanitizeDiagnosticText(extra.source, 200) : undefined,
        status: extra?.status,
        stack: extra?.stack ? sanitizeDiagnosticText(extra.stack, 600) : undefined,
    });
}

export function installBugDiagnosticsCollector() {
    if (installed || typeof window === "undefined") return;
    installed = true;

    window.addEventListener("error", (event) => {
        recordClientDiagnosticError("error", event.message || "未捕获脚本错误", {
            source: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
            stack: event.error instanceof Error ? event.error.stack : undefined,
        });
    });

    window.addEventListener("unhandledrejection", (event) => {
        const reason = event.reason;
        recordClientDiagnosticError("rejection", reason instanceof Error ? reason.message : String(reason || "未处理 Promise 拒绝"), {
            stack: reason instanceof Error ? reason.stack : undefined,
        });
    });

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const safeUrl = sanitizeDiagnosticText(rawUrl.split("?")[0], 180);
        const skipTrack = safeUrl.includes("/api/bug-reports");
        try {
            const response = await originalFetch(input, init);
            if (!skipTrack && response.status >= 400) {
                recordClientDiagnosticError("network", `HTTP ${response.status} ${init?.method || "GET"} ${safeUrl}`, {
                    source: safeUrl,
                    status: response.status,
                });
            }
            return response;
        } catch (error) {
            if (!skipTrack && !(error instanceof DOMException && error.name === "AbortError")) {
                recordClientDiagnosticError("network", `网络请求失败 ${safeUrl}: ${error instanceof Error ? error.message : String(error)}`, {
                    source: safeUrl,
                });
            }
            throw error;
        }
    };
}

export async function runClientSelfCheck(input: {
    token?: string;
    config: AiConfig;
    projectId?: string;
    projectTitle?: string;
    nodes?: CanvasNodeData[];
    agentState?: CanvasAgentState;
}): Promise<ClientSelfCheckResult> {
    const now = Date.now();
    const nodes = input.nodes || [];
    const errorNodes = nodes
        .filter((node) => node.metadata?.status === "error")
        .slice(0, 12)
        .map((node) => ({
            id: node.id,
            type: node.type,
            title: node.title || "未命名节点",
            model: node.metadata?.model,
            error: sanitizeDiagnosticText(node.metadata?.errorDetails || "未知生成错误", 260),
        }));
    const stuckLoadingNodes = nodes
        .filter((node) => node.metadata?.status === "loading" && typeof node.metadata?.startedAt === "number" && now - node.metadata.startedAt > 180_000)
        .slice(0, 8)
        .map((node) => ({
            id: node.id,
            type: node.type,
            title: node.title || "未命名节点",
            model: node.metadata?.model,
            elapsedSec: Math.round((now - (node.metadata?.startedAt || now)) / 1000),
        }));

    const configWarnings: string[] = [];
    const textModel = (input.config.textModel || input.config.model || "").trim();
    const imageModel = (input.config.imageModel || input.config.model || "").trim();
    const videoModel = (input.config.videoModel || input.config.model || "").trim();
    if (!textModel) configWarnings.push("未配置全局文本模型");
    if (!imageModel) configWarnings.push("未配置全局图片模型");
    if (input.config.channelMode === "local" && !input.config.localChannels?.length && !input.config.apiKey?.trim()) {
        configWarnings.push("本地渠道模式尚未配置任何渠道或 API Key");
    }

    const server = await fetchBugReportDiagnostics(input.token);
    const clientErrors = getCapturedClientErrors().slice(-15);
    const findings: string[] = [];

    if (!server) {
        findings.push("后端自检接口无响应：请确认本地/服务器 Go 后端是否在线或网络是否中断。");
    } else if (!server.dbOk) {
        findings.push("后端数据库心跳异常（DBOK=false）。");
    }
    if (errorNodes.length) {
        findings.push(`画布发现 ${errorNodes.length} 个报错节点，首条：${errorNodes[0].title}（${errorNodes[0].model || "未知模型"}）→ ${errorNodes[0].error}`);
    }
    if (stuckLoadingNodes.length) {
        findings.push(`画布发现 ${stuckLoadingNodes.length} 个持续超 3 分钟的 loading 节点（最长 ${stuckLoadingNodes[0].elapsedSec}s）。`);
    }
    if (clientErrors.length) {
        const latest = clientErrors[clientErrors.length - 1];
        findings.push(`前端近期捕获 ${clientErrors.length} 条异常，最近一条 [${latest.kind}]：${latest.message}`);
    }
    if (server?.recentServerErrors?.length) {
        const latest = server.recentServerErrors[0];
        findings.push(`后端近期记录 ${server.recentServerErrors.length} 条模型接口失败，最近一条：${latest.model || latest.endpoint}（HTTP ${latest.status}）${latest.error ? `→ ${latest.error}` : ""}`);
    }
    if (configWarnings.length) {
        findings.push(`模型配置检查：${configWarnings.join("；")}`);
    }
    if (!findings.length) {
        findings.push("未检测到明显未捕获异常或失败节点；如为交互/出图效果问题，请结合用户描述复现。");
    }

    return {
        checkedAt: new Date(now).toISOString(),
        pageUrl: typeof window !== "undefined" ? sanitizeDiagnosticText(window.location.href, 300) : "",
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
        server,
        canvas: {
            projectId: input.projectId,
            projectTitle: input.projectTitle,
            nodeCount: nodes.length,
            pinnedCount: nodes.filter((node) => node.metadata?.pinned).length,
            errorNodes,
            stuckLoadingNodes,
            agentPhase: input.agentState?.phase,
        },
        configHealth: {
            channelMode: input.config.channelMode || "local",
            textModel,
            imageModel,
            videoModel,
            localChannelCount: input.config.localChannels?.length || 0,
            warnings: configWarnings,
        },
        clientErrors,
        findings,
        diagnosisSummary: findings.map((item, idx) => `${idx + 1}. ${item}`).join("\n"),
    };
}

export function formatClientBugMarkdown(params: {
    category: string;
    title: string;
    description: string;
    contact?: string;
    check: ClientSelfCheckResult | null;
}) {
    const lines = [
        `## [BUG 报告] ${params.title || params.description.slice(0, 40) || "未命名问题"}`,
        `- 分类：${params.category}`,
        ...(params.contact ? [`- 反馈人/联系：${params.contact}`] : []),
        `- 版本：${params.check?.server?.appVersion || "unknown"}`,
        `- 页面：${params.check?.pageUrl || "-"}`,
        `- 时间：${params.check?.checkedAt || new Date().toISOString()}`,
        "",
        "### 用户描述",
        params.description || "（未填写）",
        "",
        "### 程序自检定位",
        params.check?.diagnosisSummary || "（未执行自检）",
    ];
    return lines.join("\n");
}
