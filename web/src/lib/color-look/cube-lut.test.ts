import assert from "node:assert/strict";
import test from "node:test";

import {
    applyCubeLutToImageData,
    extractColorLookFromPixels,
    formatColorLookUpstreamPrompt,
    oklabToSrgb,
    parseCubeLut,
    serializeCubeLut,
    srgbToOklab,
} from "./cube-lut";

test("srgbToOklab and oklabToSrgb round-trip primary and neutral colors", () => {
    const samples: Array<[number, number, number]> = [
        [0, 0, 0],
        [1, 1, 1],
        [0.85, 0.22, 0.14],
        [0.12, 0.48, 0.88],
        [0.5, 0.5, 0.5],
    ];
    for (const [r, g, b] of samples) {
        const [L, a, ob] = srgbToOklab(r, g, b);
        const [rr, gg, bb] = oklabToSrgb(L, a, ob);
        assert.ok(Math.abs(rr - r) < 1e-4);
        assert.ok(Math.abs(gg - g) < 1e-4);
        assert.ok(Math.abs(bb - b) < 1e-4);
    }
});

test("parseCubeLut and serializeCubeLut round-trip a 3D LUT and reject 1D LUTs", () => {
    const cube = [
        'TITLE "Test Warm"',
        "LUT_3D_SIZE 17",
        ...Array.from({ length: 17 * 17 * 17 }, (_, idx) => {
            const b = Math.floor(idx / (17 * 17)) / 16;
            const g = Math.floor((idx % (17 * 17)) / 17) / 16;
            const r = (idx % 17) / 16;
            return `${r.toFixed(6)} ${g.toFixed(6)} ${b.toFixed(6)}`;
        }),
    ].join("\n");

    const parsed = parseCubeLut(cube);
    assert.equal(parsed.title, "Test Warm");
    assert.equal(parsed.size, 17);
    assert.equal(parsed.data.length, 17 * 17 * 17 * 3);

    const serialized = serializeCubeLut(parsed);
    const reparsed = parseCubeLut(serialized);
    assert.equal(reparsed.size, 17);
    assert.equal(reparsed.title, "Test Warm");

    assert.throws(() => parseCubeLut("LUT_1D_SIZE 256\n0 0 0\n"), /only 3D LUT/i);
});

test("extractColorLookFromPixels produces 5-role palette, 33^3 LUT, and lighting prompt", () => {
    const width = 24;
    const height = 24;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            const t = (x + y) / (width + height - 2);
            rgba[idx] = Math.round(30 + t * 200);
            rgba[idx + 1] = Math.round(28 + t * 170);
            rgba[idx + 2] = Math.round(35 + t * 130);
            rgba[idx + 3] = 255;
        }
    }

    const extracted = extractColorLookFromPixels(rgba, width, height, { title: "Editorial Flash" });
    assert.equal(extracted.lut.size, 33);
    assert.equal(extracted.palette.length, 5);
    assert.deepEqual(
        extracted.palette.map((p) => p.role),
        ["shadow", "midshadow", "midtone", "highlight", "accent"],
    );
    assert.ok(extracted.recommendedLighting.length > 0);
    assert.ok(extracted.promptFragment.includes("color palette anchors"));

    const upstreamPrompt = formatColorLookUpstreamPrompt({
        name: "Editorial Flash",
        promptFragment: extracted.promptFragment,
        recommendedLighting: extracted.recommendedLighting,
        lightingKeywords: extracted.lightingKeywords,
        palette: extracted.palette,
    });
    assert.match(upstreamPrompt, /Editorial Flash/);
    assert.match(upstreamPrompt, /严禁复制参考图中的人物/);
});

test("applyCubeLutToImageData respects intensity=0 and subject protection mask", () => {
    const size = 17;
    const data = new Float32Array(size * size * size * 3);
    let ptr = 0;
    for (let b = 0; b < size; b += 1) {
        for (let g = 0; g < size; g += 1) {
            for (let r = 0; r < size; r += 1) {
                data[ptr++] = Math.min(1, (r / (size - 1)) * 0.6 + 0.3);
                data[ptr++] = (g / (size - 1)) * 0.8;
                data[ptr++] = (b / (size - 1)) * 0.8;
            }
        }
    }
    const lut = { title: "Shift", size, domainMin: [0, 0, 0] as [number, number, number], domainMax: [1, 1, 1] as [number, number, number], data };

    const src = new Uint8ClampedArray([
        80, 120, 160, 255, // pixel 0: unprotected
        80, 120, 160, 255, // pixel 1: protected by mask
    ]);
    const mask = new Uint8ClampedArray([
        0, 0, 0, 0,
        255, 255, 255, 255,
    ]);

    const bypass = applyCubeLutToImageData({ data: src, width: 2, height: 1 }, lut, {
        intensity: 0,
        skinProtection: 0,
        subjectProtection: 0,
    });
    assert.deepEqual(Array.from(bypass), Array.from(src));

    const graded = applyCubeLutToImageData({ data: src, width: 2, height: 1 }, lut, {
        intensity: 1,
        skinProtection: 0,
        subjectProtection: 1,
        subjectMask: mask,
    });
    assert.notEqual(graded[0], src[0]);
    assert.ok(Math.abs(graded[4] - src[4]) < Math.abs(graded[0] - src[0]));
});
