"use client";

import { useEffect, useState } from "react";
import { App, Button, Empty, Input, Modal, Select, Switch, Tabs, Tag } from "antd";
import { BookmarkPlus, Brain, Palette, Plus, Sparkles, Star, Trash2 } from "lucide-react";

import { formatBrandKitAsMarkdown, parseBrandPalette, type BrandKit, type UserMemoryCategory } from "@/services/api/user-memory";
import { useMemoryBrandStore } from "@/stores/use-memory-brand-store";

type CanvasMemoryBrandModalProps = {
    open: boolean;
    onClose: () => void;
    onInsertBrandCardToCanvas?: (title: string, content: string) => void;
};

const CATEGORY_OPTIONS: Array<{ value: UserMemoryCategory; label: string; color: string }> = [
    { value: "preference", label: "长期偏好", color: "blue" },
    { value: "style", label: "视觉风格", color: "purple" },
    { value: "avoid", label: "红线禁区", color: "red" },
    { value: "workflow", label: "工作流习惯", color: "green" },
];

export function CanvasMemoryBrandModal({ open, onClose, onInsertBrandCardToCanvas }: CanvasMemoryBrandModalProps) {
    const { message } = App.useApp();
    const { memories, brandKits, isLoading, loadAll, saveMemory, toggleMemory, deleteMemory, saveBrandKit, deleteBrandKit } = useMemoryBrandStore();

    const [memCategory, setMemCategory] = useState<UserMemoryCategory>("preference");
    const [memTitle, setMemTitle] = useState("");
    const [memContent, setMemContent] = useState("");
    const [savingMem, setSavingMem] = useState(false);

    const [editingKitId, setEditingKitId] = useState<string | undefined>(undefined);
    const [kitName, setKitName] = useState("");
    const [kitSummary, setKitSummary] = useState("");
    const [kitPalette, setKitPalette] = useState("");
    const [kitTone, setKitTone] = useState("");
    const [kitLogoNotes, setKitLogoNotes] = useState("");
    const [kitForbidden, setKitForbidden] = useState("");
    const [kitDefault, setKitDefault] = useState(true);
    const [savingKit, setSavingKit] = useState(false);

    useEffect(() => {
        if (open) void loadAll();
    }, [open, loadAll]);

    const handleAddMemory = async () => {
        if (!memContent.trim()) {
            message.warning("请输入要记住的规则或偏好内容");
            return;
        }
        setSavingMem(true);
        try {
            await saveMemory({ category: memCategory, title: memTitle.trim(), content: memContent.trim(), enabled: true });
            setMemTitle("");
            setMemContent("");
            message.success("已保存到跨项目长期记忆");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存记忆失败");
        } finally {
            setSavingMem(false);
        }
    };

    const resetKitForm = () => {
        setEditingKitId(undefined);
        setKitName("");
        setKitSummary("");
        setKitPalette("");
        setKitTone("");
        setKitLogoNotes("");
        setKitForbidden("");
        setKitDefault(true);
    };

    const loadKitIntoForm = (kit: BrandKit) => {
        setEditingKitId(kit.id);
        setKitName(kit.name);
        setKitSummary(kit.summary);
        setKitPalette(parseBrandPalette(kit.paletteJson).join(", "));
        setKitTone(kit.tone);
        setKitLogoNotes(kit.logoNotes);
        setKitForbidden(kit.forbidden);
        setKitDefault(kit.isDefault);
    };

    const fillFootwearSampleKit = () => {
        setEditingKitId(undefined);
        setKitName("示例：科技竞速跑鞋 KV 规范");
        setKitSummary("冷峻棚拍 + 清晰中底碳板/网眼纹理，画面强调速度张力与轻盈空气感。");
        setKitPalette("#0B1120, #38BDF8, #F8FAFC, #F97316");
        setKitTone("45° 低机位广角微仰拍，冷白主光勾勒鞋身轮廓，地面轻微镜面反光");
        setKitLogoNotes("顶部或左上保留 25% 干净负空间用于 Slogan 与主标题，鞋侧 Logo 严禁遮挡或畸变");
        setKitForbidden("禁止重度暖黄/赛博滤镜染偏鞋面本色；禁止中底结构融化、塑料反光或多余手指");
        setKitDefault(true);
    };

    const handleSaveKit = async () => {
        if (!kitName.trim()) {
            message.warning("请输入品牌名称");
            return;
        }
        setSavingKit(true);
        try {
            await saveBrandKit({
                id: editingKitId,
                name: kitName.trim(),
                summary: kitSummary.trim(),
                paletteJson: kitPalette.trim(),
                tone: kitTone.trim(),
                logoNotes: kitLogoNotes.trim(),
                forbidden: kitForbidden.trim(),
                isDefault: kitDefault,
            });
            resetKitForm();
            message.success("品牌资产包已保存，后续 Agent 对话将自动遵循默认品牌规范");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存品牌资产包失败");
        } finally {
            setSavingKit(false);
        }
    };

    return (
        <Modal
            open={open}
            title={(
                <div className="flex items-center gap-2">
                    <Brain className="size-4 text-primary" />
                    <span>跨项目记忆 &amp; 品牌资产包</span>
                </div>
            )}
            onCancel={onClose}
            footer={null}
            width={820}
            destroyOnHidden
        >
            <Tabs
                defaultActiveKey="memories"
                items={[
                    {
                        key: "memories",
                        label: (
                            <span className="inline-flex items-center gap-1.5">
                                <Brain className="size-3.5" />
                                长期记忆（{memories.filter((m) => m.enabled).length}/{memories.length}）
                            </span>
                        ),
                        children: (
                            <div className="space-y-4">
                                <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                    <div className="mb-2 text-xs opacity-75">
                                        启用的记忆会在每次 Canvas Agent 对话时自动注入；也可以直接在对话里说「以后记住…」让 Agent 自动沉淀。
                                    </div>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[130px_1fr]">
                                        <Select
                                            value={memCategory}
                                            onChange={setMemCategory}
                                            options={CATEGORY_OPTIONS.map(({ value, label }) => ({ value, label }))}
                                        />
                                        <Input
                                            placeholder="标题（可选，如：鞋服本色锁定）"
                                            value={memTitle}
                                            onChange={(e) => setMemTitle(e.target.value)}
                                        />
                                    </div>
                                    <Input.TextArea
                                        className="mt-2"
                                        rows={2}
                                        placeholder="输入跨项目长期规则，例如：运动鞋 KV 默认保留顶部 25% 干净标题区；模特皮肤保持自然质感，禁止过度磨皮。"
                                        value={memContent}
                                        onChange={(e) => setMemContent(e.target.value)}
                                    />
                                    <div className="mt-2 flex justify-end">
                                        <Button type="primary" size="small" loading={savingMem} icon={<Plus className="size-3.5" />} onClick={() => void handleAddMemory()}>
                                            添加记忆
                                        </Button>
                                    </div>
                                </div>

                                <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
                                    {memories.length === 0 ? (
                                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={isLoading ? "加载中..." : "暂无长期记忆"} />
                                    ) : (
                                        memories.map((item) => {
                                            const cat = CATEGORY_OPTIONS.find((c) => c.value === item.category) ?? CATEGORY_OPTIONS[0];
                                            return (
                                                <div key={item.id} className="flex items-start justify-between gap-3 rounded-xl border border-black/10 p-3 dark:border-white/10">
                                                    <div className="min-w-0 flex-1 space-y-1">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <Tag color={cat.color} className="!m-0">{cat.label}</Tag>
                                                            <span className="text-sm font-medium">{item.title}</span>
                                                        </div>
                                                        <div className="whitespace-pre-wrap text-xs opacity-80">{item.content}</div>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-2">
                                                        <Switch size="small" checked={item.enabled} onChange={(checked) => void toggleMemory(item.id, checked)} />
                                                        <Button
                                                            type="text"
                                                            size="small"
                                                            danger
                                                            icon={<Trash2 className="size-3.5" />}
                                                            onClick={() => void deleteMemory(item.id)}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>
                        ),
                    },
                    {
                        key: "brands",
                        label: (
                            <span className="inline-flex items-center gap-1.5">
                                <Palette className="size-3.5" />
                                品牌资产包（{brandKits.length}）
                            </span>
                        ),
                        children: (
                            <div className="space-y-4">
                                <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-xs font-medium">{editingKitId ? "编辑品牌资产包" : "新建品牌资产包"}</span>
                                        <div className="flex items-center gap-2">
                                            <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={fillFootwearSampleKit}>
                                                填入跑鞋 KV 示例
                                            </Button>
                                            {editingKitId ? <Button size="small" onClick={resetKitForm}>取消编辑</Button> : null}
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        <Input placeholder="品牌 / 项目系列名称 *" value={kitName} onChange={(e) => setKitName(e.target.value)} />
                                        <Input placeholder="核心色板（逗号分隔，如 #0B1120, #38BDF8, 冰川白）" value={kitPalette} onChange={(e) => setKitPalette(e.target.value)} />
                                    </div>
                                    <Input.TextArea className="mt-2" rows={2} placeholder="品牌视觉基调（核心材质、氛围与视觉识别特征）" value={kitSummary} onChange={(e) => setKitSummary(e.target.value)} />
                                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        <Input.TextArea rows={2} placeholder="光影与镜头偏好（机位、光比、质感要求）" value={kitTone} onChange={(e) => setKitTone(e.target.value)} />
                                        <Input.TextArea rows={2} placeholder="Logo 与版式留白规范（主标题位置、安全区）" value={kitLogoNotes} onChange={(e) => setKitLogoNotes(e.target.value)} />
                                    </div>
                                    <Input.TextArea className="mt-2" rows={2} placeholder="红线禁区（严禁出现的偏差，如禁止染偏鞋面本色、禁止畸变 Logo）" value={kitForbidden} onChange={(e) => setKitForbidden(e.target.value)} />
                                    <div className="mt-2 flex items-center justify-between">
                                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                                            <Switch size="small" checked={kitDefault} onChange={setKitDefault} />
                                            <span>设为默认生效品牌（自动注入 Agent 上下文）</span>
                                        </label>
                                        <Button type="primary" size="small" loading={savingKit} icon={<BookmarkPlus className="size-3.5" />} onClick={() => void handleSaveKit()}>
                                            {editingKitId ? "更新品牌包" : "保存品牌包"}
                                        </Button>
                                    </div>
                                </div>

                                <div className="max-h-[280px] space-y-2 overflow-y-auto pr-1">
                                    {brandKits.length === 0 ? (
                                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={isLoading ? "加载中..." : "暂无品牌资产包"} />
                                    ) : (
                                        brandKits.map((kit) => {
                                            const colors = parseBrandPalette(kit.paletteJson);
                                            return (
                                                <div key={kit.id} className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-semibold">{kit.name}</span>
                                                            {kit.isDefault ? <Tag color="gold" className="!m-0"><Star className="mr-1 inline size-3" />当前默认</Tag> : null}
                                                        </div>
                                                        <div className="flex items-center gap-1.5">
                                                            {onInsertBrandCardToCanvas ? (
                                                                <Button
                                                                    size="small"
                                                                    onClick={() => {
                                                                        onInsertBrandCardToCanvas(`Brand Kit · ${kit.name}`, formatBrandKitAsMarkdown(kit));
                                                                        onClose();
                                                                    }}
                                                                >
                                                                    投放到画布
                                                                </Button>
                                                            ) : null}
                                                            <Button size="small" onClick={() => loadKitIntoForm(kit)}>编辑</Button>
                                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => void deleteBrandKit(kit.id)} />
                                                        </div>
                                                    </div>
                                                    {colors.length > 0 ? (
                                                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                            {colors.map((color) => (
                                                                <span key={color} className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2 py-0.5 text-[11px] dark:border-white/15">
                                                                    {/^#[0-9a-f]{3,8}$/i.test(color) ? <span className="inline-block size-2.5 rounded-full border border-black/20" style={{ backgroundColor: color }} /> : null}
                                                                    {color}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    ) : null}
                                                    {kit.summary ? <div className="mt-1.5 text-xs opacity-80">{kit.summary}</div> : null}
                                                    {kit.forbidden ? <div className="mt-1 text-xs text-red-500 dark:text-red-400">红线：{kit.forbidden}</div> : null}
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>
                        ),
                    },
                ]}
            />
        </Modal>
    );
}
