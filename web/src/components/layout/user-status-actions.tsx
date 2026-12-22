"use client";

import { useState, type CSSProperties, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Avatar, Badge, Dropdown, Form, Input, Modal, Tooltip } from "antd";
import { Bug, KeyRound, Keyboard, LogOut, Settings2, Shield } from "lucide-react";
import type { ItemType } from "antd/es/menu/interface";
import Link from "next/link";

import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { BugReportModal, readBugRepliesSeen } from "@/components/layout/bug-report-modal";
import { GitHubLink } from "@/components/layout/github-link";
import { VersionReleaseModal } from "@/components/layout/version-release-modal";
import { CreditSymbol } from "@/constant/credits";
import { cn } from "@/lib/utils";
import { canvasThemes } from "@/lib/canvas-theme";
import { fetchMyBugReports } from "@/services/api/bug-report";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";

type UserStatusActionsProps = {
    showConfig?: boolean;
    variant?: "default" | "canvas";
    onOpenShortcuts?: () => void;
    accountOpen?: boolean;
    onAccountOpenChange?: (open: boolean) => void;
    accountRef?: RefObject<HTMLDivElement | null>;
    getPopupContainer?: (node: HTMLElement) => HTMLElement;
};

export function UserStatusActions({ showConfig = true, variant = "default", onOpenShortcuts, accountOpen, onAccountOpenChange, accountRef, getPopupContainer }: UserStatusActionsProps) {
    const { message } = App.useApp();
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const user = useUserStore((state) => state.user);
    const token = useUserStore((state) => state.token);
    const logout = useUserStore((state) => state.clearSession);
    const changePassword = useUserStore((state) => state.changePassword);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [passwordModalOpen, setPasswordModalOpen] = useState(false);
    const [savingPassword, setSavingPassword] = useState(false);
    const [bugModalOpen, setBugModalOpen] = useState(false);
    const [bugModalTab, setBugModalTab] = useState<"submit" | "mine">("submit");
    const [passwordForm] = Form.useForm<{ oldPassword: string; newPassword: string; confirmPassword: string }>();

    const myBugQuery = useQuery({
        queryKey: ["my-bug-reports-badge", token],
        queryFn: () => fetchMyBugReports(token, { page: 1, pageSize: 10 }),
        enabled: Boolean(token && user && user.role !== "guest"),
        refetchInterval: 60_000,
        retry: false,
    });
    const latestReplyAt = (myBugQuery.data?.items || [])
        .map((item) => item.repliedAt || "")
        .filter(Boolean)
        .sort()
        .pop() || "";
    const hasUnreadReply = Boolean(latestReplyAt && latestReplyAt > readBugRepliesSeen());

    const handleChangePassword = async () => {
        try {
            const values = await passwordForm.validateFields();
            if (values.newPassword !== values.confirmPassword) {
                message.error("两次输入的新密码不一致");
                return;
            }
            setSavingPassword(true);
            await changePassword({ oldPassword: values.oldPassword, newPassword: values.newPassword });
            message.success("密码修改成功");
            passwordForm.resetFields();
            setPasswordModalOpen(false);
        } catch (error) {
            if (error && typeof error === "object" && "errorFields" in error) return;
            message.error(error instanceof Error ? error.message : "修改密码失败");
        } finally {
            setSavingPassword(false);
        }
    };
    const canvasTheme = canvasThemes[theme];
    const userName = user?.displayName || user?.username || "";
    const credits = user?.credits ?? 0;
    const avatarUrl = user?.avatarUrl?.trim();
    const avatarText = (userName.trim()[0] || "U").toUpperCase();
    const naturalIconClass = "inline-flex size-7 shrink-0 items-center justify-center text-stone-600 transition hover:text-stone-950 dark:text-stone-300 dark:hover:text-white [&_svg]:size-4";
    const iconStyle: CSSProperties | undefined = variant === "canvas" ? { color: canvasTheme.node.text } : undefined;
    const versionStyle = iconStyle;
    const gitHubClassName = "size-7 text-base";
    const gitHubStyle = iconStyle;
    const avatarStyle: CSSProperties | undefined = variant === "canvas" ? { borderColor: canvasTheme.toolbar.border, color: canvasTheme.node.text, background: "transparent" } : undefined;
    const menuItems: ItemType[] = [
        { key: "user", disabled: true, label: <span className="font-medium text-current">{userName}</span> },
        ...(user?.role === "admin" ? [{ key: "admin", icon: <Shield className="size-4" />, label: <Link href="/admin">管理后台</Link> }] : []),
        ...(user
            ? [
                  {
                      key: "bug-feedback",
                      icon: <Bug className="size-4" />,
                      label: (
                          <span className="inline-flex items-center gap-1.5">
                              <span>反馈与工单</span>
                              {hasUnreadReply ? <Badge dot /> : null}
                          </span>
                      ),
                      onClick: () => {
                          setBugModalTab(hasUnreadReply ? "mine" : "submit");
                          setBugModalOpen(true);
                      },
                  },
              ]
            : []),
        ...(user ? [{ key: "change-password", icon: <KeyRound className="size-4" />, label: "修改密码", onClick: () => setPasswordModalOpen(true) }] : []),
        ...(onOpenShortcuts ? [{ key: "shortcuts", icon: <Keyboard className="size-4" />, label: "快捷键", onClick: onOpenShortcuts }] : []),
        { type: "divider" },
        { key: "logout", icon: <LogOut className="size-4" />, label: "退出登录", onClick: logout },
    ];

    return (
        <div className="inline-flex shrink-0 items-center gap-1">
            {showConfig ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={() => openConfigDialog(false)} aria-label="配置" title="配置">
                    <Settings2 className="size-4" />
                </button>
            ) : null}
            <AnimatedThemeToggler theme={theme} onThemeChange={setTheme} className={naturalIconClass} style={iconStyle} aria-label={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"} title={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"} />
            <VersionReleaseModal style={versionStyle} />
            <GitHubLink className={cn("bg-transparent hover:bg-transparent dark:hover:bg-transparent", gitHubClassName)} style={gitHubStyle} />
            {variant === "canvas" && user ? (
                <Tooltip title="当前算力点余额" placement="bottom">
                    <div className="flex h-8 shrink-0 items-center gap-1.5 px-1.5 text-xs font-medium tabular-nums opacity-75 transition hover:opacity-100" style={{ color: canvasTheme.node.text }}>
                        <CreditSymbol className="text-sm leading-none" />
                        <span>{credits.toLocaleString()}</span>
                    </div>
                </Tooltip>
            ) : null}
            {!user && onOpenShortcuts ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={onOpenShortcuts} aria-label="快捷键" title="快捷键">
                    <Keyboard className="size-4" />
                </button>
            ) : null}
            {!user ? (
                <Link href="/login" className="px-1.5 text-sm font-medium text-stone-600 underline-offset-4 transition hover:text-stone-950 hover:underline dark:text-stone-300 dark:hover:text-stone-100" style={iconStyle}>
                    登录
                </Link>
            ) : null}
            {user ? (
                <div ref={accountRef}>
                    <Dropdown open={accountOpen} onOpenChange={onAccountOpenChange} trigger={["click"]} placement="bottomRight" getPopupContainer={getPopupContainer} styles={{ root: { minWidth: 150 } }} menu={{ items: menuItems }}>
                        <button type="button" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-transparent p-0 text-[0] leading-[0] transition" aria-label="账户菜单">
                            <Badge dot={hasUnreadReply} offset={[-2, 2]}>
                                <Avatar
                                    size={24}
                                    src={avatarUrl ? <img src={avatarUrl} alt={userName} referrerPolicy="no-referrer" /> : undefined}
                                    alt={userName}
                                    className="!flex !items-center !justify-center border border-stone-300 bg-transparent text-[11px] font-semibold text-stone-800 transition hover:border-stone-500 hover:text-stone-950 dark:border-stone-700 dark:text-stone-100 dark:hover:border-stone-400 dark:hover:text-white"
                                    style={avatarStyle}
                                >
                                    {avatarText}
                                </Avatar>
                            </Badge>
                        </button>
                    </Dropdown>
                </div>
            ) : null}
            <Modal
                title="修改密码"
                open={passwordModalOpen}
                onCancel={() => {
                    passwordForm.resetFields();
                    setPasswordModalOpen(false);
                }}
                onOk={() => void handleChangePassword()}
                confirmLoading={savingPassword}
                okText="确认修改"
                cancelText="取消"
                destroyOnHidden
            >
                <Form form={passwordForm} layout="vertical" requiredMark={false} className="mt-3">
                    <Form.Item name="oldPassword" label="当前密码" rules={[{ required: true, message: "请输入当前密码" }]}>
                        <Input.Password autoComplete="current-password" placeholder="请输入当前使用的密码" />
                    </Form.Item>
                    <Form.Item name="newPassword" label="新密码" rules={[{ required: true, message: "请输入新密码" }, { min: 6, message: "新密码至少 6 位" }]}>
                        <Input.Password autoComplete="new-password" placeholder="至少 6 位字符" />
                    </Form.Item>
                    <Form.Item
                        name="confirmPassword"
                        label="确认新密码"
                        dependencies={["newPassword"]}
                        rules={[
                            { required: true, message: "请再次输入新密码" },
                            ({ getFieldValue }) => ({
                                validator(_, value) {
                                    if (!value || getFieldValue("newPassword") === value) return Promise.resolve();
                                    return Promise.reject(new Error("两次输入的新密码不一致"));
                                },
                            }),
                        ]}
                    >
                        <Input.Password autoComplete="new-password" placeholder="请再次输入新密码" />
                    </Form.Item>
                </Form>
            </Modal>
            <BugReportModal open={bugModalOpen} defaultTab={bugModalTab} onClose={() => setBugModalOpen(false)} />
        </div>
    );
}
