"use client";

import { getProxyUrl } from "@/services/image-storage";

export type ImageCropRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};

export type ImageAngleTransform = {
    horizontalAngle: number;
    pitchAngle: number;
    cameraDistance: number;
    wideAngle: boolean;
};

export type ImageUpscaleAlgorithm = "nearest" | "bilinear" | "high";

export const MAX_UPSCALE_LONG_EDGE = 4096;

export type ImageUpscaleParams = {
    targetLongEdge: number;
    algorithm: ImageUpscaleAlgorithm;
};

export type ImageSplitParams = {
    horizontalLines: number[];
    verticalLines: number[];
};

export type ImageSplitPiece = {
    row: number;
    column: number;
    dataUrl: string;
};

export async function cropDataUrl(dataUrl: string, crop?: ImageCropRect) {
    const image = await loadImage(dataUrl);
    if (crop) {
        return drawCrop(image, Math.floor(crop.x * image.width), Math.floor(crop.y * image.height), Math.ceil(crop.width * image.width), Math.ceil(crop.height * image.height));
    }
    const size = Math.min(image.width, image.height);
    const sx = Math.max(0, Math.floor((image.width - size) / 2));
    const sy = Math.max(0, Math.floor((image.height - size) / 2));
    return drawCrop(image, sx, sy, size, size);
}

export async function splitDataUrl(dataUrl: string, params: ImageSplitParams): Promise<ImageSplitPiece[]> {
    const image = await loadImage(dataUrl);
    const xCuts = buildSplitCuts(params.verticalLines, image.width);
    const yCuts = buildSplitCuts(params.horizontalLines, image.height);
    const pieces: ImageSplitPiece[] = [];

    for (let row = 0; row < yCuts.length - 1; row += 1) {
        const sy = yCuts[row];
        const sh = yCuts[row + 1] - sy;
        for (let column = 0; column < xCuts.length - 1; column += 1) {
            const sx = xCuts[column];
            const sw = xCuts[column + 1] - sx;
            pieces.push({ row, column, dataUrl: drawCrop(image, sx, sy, sw, sh) });
        }
    }

    return pieces;
}

function buildSplitCuts(lines: number[], size: number) {
    return [0, ...lines.map((line) => Math.round(line * size)).filter((line) => line > 0 && line < size).sort((a, b) => a - b), size];
}

export async function transformAngleDataUrl(dataUrl: string, params: ImageAngleTransform) {
    const image = await loadImage(dataUrl);
    const canvas = document.createElement("canvas");
    const padding = Math.round(Math.max(image.width, image.height) * 0.18);
    canvas.width = image.width + padding * 2;
    canvas.height = image.height + padding * 2;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.clearRect(0, 0, canvas.width, canvas.height);

    const horizontal = params.horizontalAngle / 60;
    const pitch = params.pitchAngle / 45;
    const distanceScale = 1.12 - params.cameraDistance * 0.035;
    const wideScale = params.wideAngle ? 0.88 : 1;
    const scale = Math.max(0.64, Math.min(1.1, distanceScale * wideScale));
    const width = image.width * scale * (1 - Math.abs(horizontal) * 0.28);
    const height = image.height * scale * (1 - Math.abs(pitch) * 0.18);
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const skewX = horizontal * image.width * 0.18;
    const skewY = pitch * image.height * 0.12;
    const x = cx - width / 2 + horizontal * padding * 0.5;
    const y = cy - height / 2 + pitch * padding * 0.45;

    context.save();
    context.setTransform(1, pitch * 0.08, horizontal * -0.1, 1, 0, 0);
    context.drawImage(image, x + skewX, y + skewY, width, height);
    context.restore();

    if (params.wideAngle) {
        const gradient = context.createRadialGradient(cx, cy, Math.min(canvas.width, canvas.height) * 0.2, cx, cy, Math.max(canvas.width, canvas.height) * 0.62);
        gradient.addColorStop(0, "rgba(255,255,255,0)");
        gradient.addColorStop(1, "rgba(0,0,0,0.18)");
        context.fillStyle = gradient;
        context.fillRect(0, 0, canvas.width, canvas.height);
    }

    return canvas.toDataURL("image/png");
}

export async function upscaleDataUrl(dataUrl: string, params: ImageUpscaleParams) {
    const image = await loadImage(dataUrl);
    const { width, height } = resolveUpscaleSize(image.width, image.height, params.targetLongEdge);
    return params.algorithm === "high" ? drawStepUpscale(image, width, height) : drawResize(image, image.width, image.height, width, height, params.algorithm);
}

export async function compositeCropBackDataUrl(baseDataUrl: string, patchDataUrl: string, rect: ImageCropRect, featherRatio = 0.08) {
    const [baseImage, patchImage] = await Promise.all([loadImage(baseDataUrl), loadImage(patchDataUrl)]);
    const canvas = document.createElement("canvas");
    canvas.width = baseImage.width;
    canvas.height = baseImage.height;
    const context = canvas.getContext("2d");
    if (!context) return baseDataUrl;

    context.drawImage(baseImage, 0, 0);

    const sx = Math.max(0, Math.min(baseImage.width - 1, Math.floor(rect.x * baseImage.width)));
    const sy = Math.max(0, Math.min(baseImage.height - 1, Math.floor(rect.y * baseImage.height)));
    const sw = Math.max(1, Math.min(baseImage.width - sx, Math.ceil(rect.width * baseImage.width)));
    const sh = Math.max(1, Math.min(baseImage.height - sy, Math.ceil(rect.height * baseImage.height)));

    const patchCanvas = document.createElement("canvas");
    patchCanvas.width = sw;
    patchCanvas.height = sh;
    const patchContext = patchCanvas.getContext("2d");
    if (!patchContext) return baseDataUrl;
    patchContext.imageSmoothingEnabled = true;
    patchContext.imageSmoothingQuality = "high";
    patchContext.drawImage(patchImage, 0, 0, sw, sh);

    const clampedFeather = Math.max(0, Math.min(0.25, featherRatio));
    const featherPx = Math.floor(Math.min(sw, sh) * clampedFeather);
    if (featherPx > 1) {
        applyEdgeFeather(patchContext, sw, sh, featherPx, {
            left: sx > 0,
            right: sx + sw < baseImage.width,
            top: sy > 0,
            bottom: sy + sh < baseImage.height,
        });
    }

    context.drawImage(patchCanvas, sx, sy);
    return canvas.toDataURL("image/png");
}

export async function buildRegionMarkedDataUrl(sourceDataUrl: string, region: ImageCropRect) {
    const image = await loadImage(sourceDataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) return sourceDataUrl;

    context.drawImage(image, 0, 0);
    const rx = Math.max(0, Math.min(image.width - 1, Math.floor(region.x * image.width)));
    const ry = Math.max(0, Math.min(image.height - 1, Math.floor(region.y * image.height)));
    const rw = Math.max(2, Math.min(image.width - rx, Math.ceil(region.width * image.width)));
    const rh = Math.max(2, Math.min(image.height - ry, Math.ceil(region.height * image.height)));

    context.fillStyle = "rgba(37, 99, 235, 0.38)";
    context.fillRect(rx, ry, rw, rh);
    context.save();
    context.strokeStyle = "rgba(255, 255, 255, 0.85)";
    context.lineWidth = Math.max(2, Math.round(Math.max(image.width, image.height) / 400));
    context.setLineDash([context.lineWidth * 4, context.lineWidth * 2.5]);
    context.strokeRect(rx, ry, rw, rh);
    context.restore();
    return canvas.toDataURL("image/png");
}

function applyEdgeFeather(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    feather: number,
    edges: { left: boolean; right: boolean; top: boolean; bottom: boolean },
) {
    const mask = document.createElement("canvas");
    mask.width = width;
    mask.height = height;
    const maskCtx = mask.getContext("2d");
    if (!maskCtx) return;

    maskCtx.fillStyle = "#000";
    maskCtx.fillRect(0, 0, width, height);
    maskCtx.globalCompositeOperation = "destination-in";

    const fade = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number) => {
        const grad = maskCtx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(1, "rgba(0,0,0,1)");
        maskCtx.fillStyle = grad;
        maskCtx.fillRect(rx, ry, rw, rh);
    };

    if (edges.left) fade(0, 0, feather, 0, 0, 0, feather, height);
    if (edges.right) fade(width, 0, width - feather, 0, width - feather, 0, feather, height);
    if (edges.top) fade(0, 0, 0, feather, 0, 0, width, feather);
    if (edges.bottom) fade(0, height, 0, height - feather, 0, height - feather, width, feather);

    context.save();
    context.globalCompositeOperation = "destination-in";
    context.drawImage(mask, 0, 0);
    context.restore();
}

export function resolveUpscaleSize(width: number, height: number, targetLongEdge: number) {
    const longEdge = Math.max(1, width, height);
    const target = Math.min(MAX_UPSCALE_LONG_EDGE, Math.max(1, Math.round(targetLongEdge)));
    const scale = target / longEdge;
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function drawCrop(image: HTMLImageElement, sx: number, sy: number, sw: number, sh: number) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, sw);
    canvas.height = Math.max(1, sh);
    const context = canvas.getContext("2d");
    if (!context) return image.src;
    context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
}

function drawStepUpscale(image: HTMLImageElement, width: number, height: number) {
    let source: CanvasImageSource = image;
    let sourceWidth = image.width;
    let sourceHeight = image.height;

    while (sourceWidth * 2 < width && sourceHeight * 2 < height) {
        const nextWidth = sourceWidth * 2;
        const nextHeight = sourceHeight * 2;
        const next = drawResizeCanvas(source, sourceWidth, sourceHeight, nextWidth, nextHeight, "high");
        source = next;
        sourceWidth = nextWidth;
        sourceHeight = nextHeight;
    }

    return drawResize(source, sourceWidth, sourceHeight, width, height, "high");
}

function drawResize(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number, algorithm: ImageUpscaleAlgorithm) {
    return drawResizeCanvas(source, sourceWidth, sourceHeight, width, height, algorithm).toDataURL("image/png");
}

function drawResizeCanvas(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number, algorithm: ImageUpscaleAlgorithm) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return canvas;
    context.imageSmoothingEnabled = algorithm !== "nearest";
    context.imageSmoothingQuality = algorithm === "bilinear" ? "medium" : "high";
    context.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height);
    return canvas;
}

function loadImage(dataUrl: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        let src = dataUrl;
        if (dataUrl.startsWith("http")) {
            src = getProxyUrl(dataUrl);
            image.crossOrigin = "anonymous";
        }
        image.onload = () => resolve(image);
        image.onerror = (err) => reject(err);
        image.src = src;
    });
}
