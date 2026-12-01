# 模型价格标注收尾（3 处差距）实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 把《无限画布-修改优化需求-给Gemini4.md》第 1 节「模型价格标注」的 3 处未达标项补齐，使验收清单第 1/5/6 条通过。

**架构：** 只改纯数据/纯函数层（`model-pricing.ts`）和一处大类行文案（`model-picker.tsx`）。不碰扣费逻辑、不碰后端、不加 UI 结构。

**技术栈：** TypeScript、Next.js 16、node:test（Node v24 原生类型擦除）

**规格：** `C:\Users\Administrator\Desktop\无限画布-修改优化需求-给Gemini4.md` 第 1 节 + 验收清单

## 全局约束

- 汇率固定 `CREDITS_PER_CNY = 12500`（1 元 = 12500 积分），已有值不动。
- 价格表只增不删；已有条目数值不动。
- 文案规则：积分 + 人民币，形如 `600点 ≈¥0.048`；单位非「次」时后缀 `/<单位>`。
- 不引入新依赖。
- 规格里小数规则（「最少保留 2 位」）与对照表（`10000点 ≈¥0.8`）冲突，**以对照表为准**：裁掉所有尾零。

## 审查重点（Review Focus）

- 极小金额：`440点` 必须显示 `¥0.035` 而不是 `¥0.04` 或 `¥0.0` — 由任务 1 的尾零用例钉住。
- 整十金额：`10000点` 必须 `¥0.8` 而不是 `¥0.80` — 由任务 1 的尾零用例钉住。
- 视频非 10 秒整数倍：`wan-3.0 / 720p / 5秒` 必须 `2700` — 由任务 2 钉住。
- 未知模型：不得显示任何价格标签（返回空串），避免显示错价 — 由任务 1/2 的 `undefined` 用例钉住。
- 图片类大类行不得出现「起」字（只有视频按分辨率起价才加）— 由任务 3 钉住。

---

### 任务 1：`formatCny` 裁掉小数尾零

**文件：**
- 修改：`web/src/lib/model-pricing.ts:69-75`
- 测试：`web/src/lib/model-pricing.test.ts`（新建）

- [ ] **步骤 1：编写失败的测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { formatCny, formatCreditsPrice } from "./model-pricing.ts";

test("formatCny 按 3 位精度裁掉尾零", () => {
    assert.equal(formatCny(600), "¥0.048");
    assert.equal(formatCny(440), "¥0.035");
    assert.equal(formatCny(1000), "¥0.08");
    assert.equal(formatCny(2000), "¥0.16");
    assert.equal(formatCny(10000), "¥0.8");
    assert.equal(formatCny(18000), "¥1.44");
});

test("formatCreditsPrice 拼接积分与人民币", () => {
    assert.equal(formatCreditsPrice(600), "600点 ≈¥0.048");
    assert.equal(formatCreditsPrice(2700), "2700点 ≈¥0.216");
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`cd /d/haukuen-CANVAS && node --test web/src/lib/model-pricing.test.ts`
预期：FAIL，`formatCny(1000)` 实际返回 `¥0.080`。

- [ ] **步骤 3：实现**（`web/src/lib/model-pricing.ts`）

把 `formatCny` 改为：先 `(cny).toFixed(3)` 四舍五入到 3 位，再 `Number(...)` 解析回来丢掉尾零，最后用 `String()` 输出并加 `¥` 前缀。即 `¥${String(Number(cny.toFixed(3)))}` 语义（`0.08`、`0.8`、`0.035`、`1.44` 都要正确）。保留原 JSDoc 注释并更新为「3 位精度后裁零」。

- [ ] **步骤 4：运行测试验证通过**

运行：`cd /d/haukuen-CANVAS && node --test web/src/lib/model-pricing.test.ts`
预期：PASS 2/2。

- [ ] **步骤 5：Commit**

```bash
git add web/src/lib/model-pricing.ts web/src/lib/model-pricing.test.ts
git commit -m "fix(pricing): 人民币展示裁掉小数尾零"
```

---

### 任务 2：视频价格按秒折算

**文件：**
- 修改：`web/src/lib/model-pricing.ts:99-104`（替换 `videoResolutionPrice`）
- 测试：`web/src/lib/model-pricing.test.ts`（追加）

- [ ] **步骤 1：追加失败的测试**

```ts
test("videoCredits 按 10 秒基准折算实际时长", () => {
    assert.equal(videoCredits("wan-3.0", "720p", 10), 5400);
    assert.equal(videoCredits("wan-3.0", "720p", 5), 2700);
    assert.equal(videoCredits("wan-3.0", "1080p", 5), 5400);
    assert.equal(videoCredits("minimax-h3", "768p", 5), 700);
    assert.equal(videoCredits("wan-3.0", "720p", 0), undefined);
    assert.equal(videoCredits("gpt-image-2.5", "720p", 5), undefined);
    assert.equal(videoCredits("no-such-model", "720p", 5), undefined);
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`node --test web/src/lib/model-pricing.test.ts`
预期：FAIL，`videoCredits is not a function`。

- [ ] **步骤 3：实现**

签名：`export function videoCredits(model: string, resolution: string, seconds: number): number | undefined`

取 `modelPriceEntry(model)?.variants?.[resolution]`；若无 variants 或无该分辨率 → `undefined`（图片模型与未知档位都不给价）。`seconds` 非有限数或 `<= 0` → `undefined`。否则返回 `Math.round(per10 * seconds / 10)`。

删除或保留 `videoResolutionPrice`？**保留**（导出面不变，避免破坏潜在调用），但让它改为委托 `videoCredits(model, resolution, 10)`。

- [ ] **步骤 4：运行测试验证通过**

运行：`node --test web/src/lib/model-pricing.test.ts`
预期：PASS 3/3。

- [ ] **步骤 5：Commit**

```bash
git add web/src/lib/model-pricing.ts web/src/lib/model-pricing.test.ts
git commit -m "feat(pricing): 视频价格按实际时长折算"
```

---

### 任务 3：大类行视频类显示「起」

**文件：**
- 修改：`web/src/components/model-picker.tsx:215-222`

- [ ] **步骤 1：改 `seriesPriceHint`**

按以下规则重写该函数（无需单测，纯文案；用 `tsc` 与人工核对验收）：
- 取该组所有 `PickerOption` 的 `modelPriceEntry()`，过滤掉 undefined 后若为空 → 返回 `""`。
- 最低价取各条目 `credits` 的最小值（`credits` 语义已是「最低档」）。
- 若该组任一 entry 带 `variants`（即视频模型按分辨率起价）→ 文案为 `${formatCreditsPrice(min)} 起`；否则为 `最低 ${formatCreditsPrice(min)}`。

验收：Wan 组显示 `2700点 ≈¥0.216 起`，GPT Image 组显示 `最低 600点 ≈¥0.048`。

- [ ] **步骤 2：类型检查**

运行：`cd /d/haukuen-CANVAS/web && bunx tsc --noEmit`（若无 bun，用 `npx -y typescript@5 tsc --noEmit`）
预期：无新增错误（`model-pricing.ts`、`model-picker.tsx` 相关 0 报错）。

- [ ] **步骤 3：Commit**

```bash
git add web/src/components/model-picker.tsx
git commit -m "fix(picker): 视频大类价格提示加「起」字"
```

---

## 验收对照（规格第 1 节验收清单）

| 验收条 | 覆盖任务 | 判定方式 |
|---|---|---|
| 第 1 条 `600点 ≈¥0.048`、`1000点 ≈¥0.08` | 任务 1 | 单测 |
| 第 5 条 wan-3.0 720p 5 秒 = 2700点 | 任务 2 | 单测 |
| 第 6 条 视频类显示「起」 | 任务 3 | 人工核对 + tsc |
