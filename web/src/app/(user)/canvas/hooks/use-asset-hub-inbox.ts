"use client";

import { useEffect, useRef } from "react";
import { App } from "antd";

import {
    ackAssetHubInbox,
    autoSyncImageToHub,
    ensureAssetHubStatus,
    fetchAssetHubInbox,
    getCachedAssetHubStatus,
    registerCanvasProjectToHub,
    type AssetHubItem,
} from "@/services/api/asset-hub";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasNodeData, Position } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";

const INBOX_POLL_INTERVAL_MS = 1500;

/**
 * 负责在线画布与局域网团队图库（:41600）的后台联动：
 * 1. 预热图库状态与跨窗拖图令牌；
 * 2. 注册当前画布项目到图库（支持图库端「发送到指定画布」）；
 * 3. 轮询当前项目与本人活跃画布推送收件箱，原子确认并落位到视口中心；
 * 4. 兜底将前端直连/工作流新生成的图片自动沉淀到「画布自动沉淀」（后端按 sha256 天然去重）。
 */
export function useAssetHubInbox(options: {
    projectId: string;
    projectTitle: string;
    nodes: CanvasNodeData[];
    getCanvasCenter: () => Position;
    onImportHubItems: (items: AssetHubItem[], position: Position, options?: { groupTitle?: string; senderName?: string }) => Promise<void>;
}) {
    const { projectId, projectTitle, nodes, getCanvasCenter, onImportHubItems } = options;
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();

    const getCenterRef = useRef(getCanvasCenter);
    getCenterRef.current = getCanvasCenter;
    const onImportRef = useRef(onImportHubItems);
    onImportRef.current = onImportHubItems;

    // 1. 轮询图库推送收件箱 + 预热状态
    useEffect(() => {
        if (!token || !projectId) return;

        let cancelled = false;
        let draining = false;
        const processedIds = new Set<string>();

        const drainInbox = async (force = false) => {
            if (cancelled || draining) return;
            if (!force && document.visibilityState === "hidden") return;
            const status = getCachedAssetHubStatus();
            if (!status.enabled || !status.online) return;

            draining = true;
            try {
                const { items: records } = await fetchAssetHubInbox(token, projectId, true);
                if (cancelled || !records?.length) return;

                for (const record of records) {
                    if (cancelled) break;
                    if (processedIds.has(record.id) || !record.assets?.length) continue;
                    processedIds.add(record.id);

                    const ack = await ackAssetHubInbox(token, record.id).catch(() => null);
                    if (!ack?.consumed) continue;

                    const center = getCenterRef.current();
                    try {
                        await onImportRef.current(record.assets, center, {
                            groupTitle: record.groupTitle || undefined,
                            senderName: record.senderName || undefined,
                        });
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : "接收团队图库图片失败");
                    }
                }
            } catch {
                // 静默忽略网络抖动
            } finally {
                draining = false;
            }
        };

        void ensureAssetHubStatus(token, true).then((status) => {
            if (!cancelled && status.enabled && status.online) {
                void drainInbox(true);
            }
        });

        const timer = window.setInterval(() => {
            void drainInbox(false);
        }, INBOX_POLL_INTERVAL_MS);

        const handleWake = () => {
            if (document.visibilityState === "visible") {
                void ensureAssetHubStatus(token).then((status) => {
                    if (!cancelled && status.enabled && status.online) {
                        void drainInbox(true);
                    }
                });
            }
        };
        window.addEventListener("focus", handleWake);
        document.addEventListener("visibilitychange", handleWake);

        return () => {
            cancelled = true;
            window.clearInterval(timer);
            window.removeEventListener("focus", handleWake);
            document.removeEventListener("visibilitychange", handleWake);
        };
    }, [message, projectId, token]);

    // 2. 防抖登记当前打开的画布项目，便于图库侧「发送到指定画布」
    const imageCount = nodes.filter((node) => isCanvasImageNodeType(node.type) && Boolean(node.metadata?.content)).length;
    useEffect(() => {
        if (!token || !projectId) return;
        const timer = window.setTimeout(() => {
            const status = getCachedAssetHubStatus();
            if (!status.enabled || !status.online) return;
            void registerCanvasProjectToHub(token, projectId, {
                title: projectTitle || "未命名画布",
                nodeCount: nodes.length,
                imageCount,
            }).catch(() => undefined);
        }, 1800);
        return () => window.clearTimeout(timer);
    }, [imageCount, nodes.length, projectId, projectTitle, token]);

    // 3. 兜底自动沉淀新生成的图片节点（捕获直连/工作流等未走服务端 canvas_task 的路径，按 sha256 天然去重）
    const seenGeneratedRef = useRef<Set<string>>(new Set());
    const initializedProjectRef = useRef<string>("");

    useEffect(() => {
        if (!token || !projectId) return;

        // 初次载入项目时仅记录存量图片，避免反复同步历史旧图
        if (initializedProjectRef.current !== projectId) {
            initializedProjectRef.current = projectId;
            const initial = new Set<string>();
            for (const node of nodes) {
                if (isCanvasImageNodeType(node.type) && node.metadata?.content) {
                    initial.add(`${node.id}::${node.metadata.storageKey || node.metadata.content.slice(0, 120)}`);
                }
            }
            seenGeneratedRef.current = initial;
            return;
        }

        const status = getCachedAssetHubStatus();
        if (!status.enabled || !status.online) return;

        for (const node of nodes) {
            if (!isCanvasImageNodeType(node.type)) continue;
            const content = node.metadata?.content;
            if (!content || node.metadata?.status === "loading" || node.metadata?.status === "error") continue;
            // 跳过本来就是从图库导入的节点
            if (node.metadata?.hubAssetId) continue;

            const fingerprint = `${node.id}::${node.metadata?.storageKey || content.slice(0, 120)}`;
            if (seenGeneratedRef.current.has(fingerprint)) continue;
            seenGeneratedRef.current.add(fingerprint);

            // 仅对明确来自 AI 生图/编辑的节点执行自动沉淀（带 generationType/imageTaskId/model/prompt），避免误把手动上传参考图当作自动沉淀
            const isGenerated = Boolean(
                node.metadata?.imageTaskId ||
                node.metadata?.generationType ||
                node.metadata?.model ||
                node.metadata?.workflowRef,
            );
            if (!isGenerated) continue;

            void autoSyncImageToHub(token, {
                imageUrl: content,
                storageKey: node.metadata?.storageKey,
                name: node.title || undefined,
                prompt: node.metadata?.prompt || undefined,
                model: node.metadata?.model || undefined,
                projectId,
                projectTitle: projectTitle || undefined,
                nodeId: node.id,
            }).catch(() => undefined);
        }
    }, [nodes, projectId, projectTitle, token]);
}
