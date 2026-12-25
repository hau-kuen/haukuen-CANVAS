"use client";

import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type ViewportTransform } from "../types";

type ViewportSnapshotInput = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    viewport: ViewportTransform;
    viewportSize: { width: number; height: number };
    selectedNodeIds?: Iterable<string>;
    maxEdge?: number;
};

const TYPE_COLORS: Record<CanvasNodeType, { fill: string; stroke: string; badge: string }> = {
    [CanvasNodeType.Image]: { fill: "#1e293b", stroke: "#38bdf8", badge: "IMG" },
    [CanvasNodeType.Panorama]: { fill: "#1e293b", stroke: "#22d3ee", badge: "360" },
    [CanvasNodeType.Video]: { fill: "#2e1065", stroke: "#a855f7", badge: "VID" },
    [CanvasNodeType.Audio]: { fill: "#064e3b", stroke: "#34d399", badge: "AUD" },
    [CanvasNodeType.Text]: { fill: "#27272a", stroke: "#f59e0b", badge: "TXT" },
    [CanvasNodeType.Config]: { fill: "#1f2937", stroke: "#9ca3af", badge: "CFG" },
    [CanvasNodeType.Director]: { fill: "#3b0764", stroke: "#f472b6", badge: "3D" },
    [CanvasNodeType.ColorLook]: { fill: "#3f1729", stroke: "#ec4899", badge: "LUT" },
    [CanvasNodeType.ColorGrading]: { fill: "#113632", stroke: "#14b8a6", badge: "GRD" },
    [CanvasNodeType.PoseCard]: { fill: "#0c2d48", stroke: "#38bdf8", badge: "POS" },
    [CanvasNodeType.Group]: { fill: "rgba(148, 163, 184, 0.08)", stroke: "#94a3b8", badge: "GRP" },
};

export function renderCanvasViewportSnapshot(input: ViewportSnapshotInput): string | null {
    if (typeof document === "undefined" || !input.nodes.length) return null;
    const zoom = Math.max(0.05, input.viewport.k || 1);
    const viewLeft = -input.viewport.x / zoom;
    const viewTop = -input.viewport.y / zoom;
    const viewWidth = Math.max(1, input.viewportSize.width / zoom);
    const viewHeight = Math.max(1, input.viewportSize.height / zoom);

    const visibleNodes = input.nodes.filter(
        (node) =>
            node.position.x + node.width >= viewLeft &&
            node.position.x <= viewLeft + viewWidth &&
            node.position.y + node.height >= viewTop &&
            node.position.y <= viewTop + viewHeight,
    );

    let worldLeft = viewLeft;
    let worldTop = viewTop;
    let worldWidth = viewWidth;
    let worldHeight = viewHeight;

    if (!visibleNodes.length) {
        const minX = Math.min(...input.nodes.map((node) => node.position.x));
        const minY = Math.min(...input.nodes.map((node) => node.position.y));
        const maxX = Math.max(...input.nodes.map((node) => node.position.x + node.width));
        const maxY = Math.max(...input.nodes.map((node) => node.position.y + node.height));
        const pad = 80;
        worldLeft = minX - pad;
        worldTop = minY - pad;
        worldWidth = Math.max(200, maxX - minX + pad * 2);
        worldHeight = Math.max(200, maxY - minY + pad * 2);
    }

    const maxEdge = Math.max(320, Math.min(768, input.maxEdge || 640));
    const scale = maxEdge / Math.max(worldWidth, worldHeight);
    const canvasWidth = Math.max(160, Math.round(worldWidth * scale));
    const canvasHeight = Math.max(120, Math.round(worldHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#111318";
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const toX = (x: number) => (x - worldLeft) * scale;
    const toY = (y: number) => (y - worldTop) * scale;
    const selected = new Set(input.selectedNodeIds || []);
    const nodeMap = new Map(input.nodes.map((node) => [node.id, node]));

    // Draw groups first
    for (const node of input.nodes) {
        if (node.type !== CanvasNodeType.Group) continue;
        const x = toX(node.position.x);
        const y = toY(node.position.y);
        const w = Math.max(4, node.width * scale);
        const h = Math.max(4, node.height * scale);
        const palette = TYPE_COLORS[CanvasNodeType.Group];
        ctx.save();
        ctx.fillStyle = palette.fill;
        ctx.strokeStyle = selected.has(node.id) ? "#60a5fa" : palette.stroke;
        ctx.lineWidth = selected.has(node.id) ? 2 : 1;
        ctx.setLineDash([5, 4]);
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
        if (w >= 48) {
            ctx.fillStyle = "#cbd5e1";
            ctx.font = "10px sans-serif";
            ctx.fillText(`GRP ${(node.title || "").slice(0, 14)}`, x + 4, y + 12);
        }
    }

    // Draw connections
    ctx.strokeStyle = "rgba(148, 163, 184, 0.55)";
    ctx.lineWidth = 1.2;
    for (const conn of input.connections) {
        const from = nodeMap.get(conn.fromNodeId);
        const to = nodeMap.get(conn.toNodeId);
        if (!from || !to) continue;
        const x1 = toX(from.position.x + from.width);
        const y1 = toY(from.position.y + from.height / 2);
        const x2 = toX(to.position.x);
        const y2 = toY(to.position.y + to.height / 2);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
    }

    // Draw regular nodes
    for (const node of input.nodes) {
        if (node.type === CanvasNodeType.Group) continue;
        const x = toX(node.position.x);
        const y = toY(node.position.y);
        const w = Math.max(8, node.width * scale);
        const h = Math.max(8, node.height * scale);
        const palette = TYPE_COLORS[node.type] || TYPE_COLORS[CanvasNodeType.Text];
        const isSelected = selected.has(node.id);

        ctx.fillStyle = palette.fill;
        ctx.strokeStyle = isSelected ? "#facc15" : palette.stroke;
        ctx.lineWidth = isSelected ? 2.2 : 1.2;
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);

        if (w >= 36 && h >= 22) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(x + 2, y + 2, w - 4, h - 4);
            ctx.clip();
            ctx.fillStyle = isSelected ? "#fef08a" : "#e2e8f0";
            ctx.font = "bold 10px sans-serif";
            ctx.fillText(`${palette.badge} #${node.id.slice(-4)}`, x + 4, y + 13);
            if (h >= 34 && node.title) {
                ctx.fillStyle = "#94a3b8";
                ctx.font = "10px sans-serif";
                ctx.fillText(node.title.slice(0, 14), x + 4, y + 26);
            }
            ctx.restore();
        }
    }

    return canvas.toDataURL("image/png");
}
