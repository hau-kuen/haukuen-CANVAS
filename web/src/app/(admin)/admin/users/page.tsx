"use client";

import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, SafetyCertificateOutlined, SearchOutlined } from "@ant-design/icons";
import { ProTable, type ProColumns } from "@ant-design/pro-components";
import { Avatar, Button, Card, Col, Divider, Flex, Form, Input, InputNumber, Modal, Row, Select, Space, Switch, Tag, Tooltip, Typography } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";

import type { AdminUser } from "@/services/api/admin";
import { ADMIN_USER_PERMISSIONS, DEFAULT_USER_PERMISSIONS, type UserPermissions } from "@/services/api/auth";
import { useAdminUsers } from "./use-admin-users";

type UserFormValues = Partial<AdminUser> & { password?: string };

const PERMISSION_ITEMS: Array<{ key: keyof UserPermissions; label: string; tip: string; width: number }> = [
    { key: "canUploadTeamAsset", label: "上传资产", tip: "允许向团队共享资产库上传参考图与成品", width: 88 },
    { key: "canCurateTeamAsset", label: "标精选", tip: "允许标记「主图/精选」，供全员与 Agent 优先检索", width: 82 },
    { key: "canDeleteTeamAsset", label: "删他人资产", tip: "允许删除他人上传到团队库的资产（关闭时仅可删本人资产）", width: 96 },
    { key: "canUseLocalGPU", label: "本机显卡", tip: "允许调用局域网服务器本机 GPU / ComfyUI 算力", width: 88 },
    { key: "canRequestExternalShare", label: "申请分享", tip: "允许提交外网客户只读画布分享申请（需管理员审批）", width: 88 },
];

function resolveRowPermissions(user: AdminUser): UserPermissions {
    if (user.role === "admin") return ADMIN_USER_PERMISSIONS;
    return { ...DEFAULT_USER_PERMISSIONS, ...(user.permissions || {}) };
}

const roleOptions = [
    { label: "普通用户", value: "user" },
    { label: "管理员", value: "admin" },
];

const statusOptions = [
    { label: "正常", value: "active" },
    { label: "禁用", value: "ban" },
];

export default function AdminUsersPage() {
    const {
        users,
        keyword,
        page,
        pageSize,
        total,
        isLoading,
        teamAuthPolicy,
        isLoadingPolicy,
        isSavingPolicy,
        updatingPermissionUserId,
        searchUsers,
        changePage,
        changePageSize,
        resetFilters,
        refreshUsers,
        saveUser: saveAdminUser,
        adjustCredits,
        deleteUser,
        saveTeamAuthPolicy,
        updateUserPermissions,
    } = useAdminUsers();
    const [form] = Form.useForm<UserFormValues>();
    const editingRole = Form.useWatch("role", form);
    const [keywordText, setKeywordText] = useState(keyword);
    const [editingUser, setEditingUser] = useState<Partial<AdminUser> | null>(null);
    const [deletingUser, setDeletingUser] = useState<AdminUser | null>(null);

    useEffect(() => setKeywordText(keyword), [keyword]);

    useEffect(() => {
        if (editingUser) {
            form.setFieldsValue({
                role: "user",
                status: "active",
                permissions: { ...DEFAULT_USER_PERMISSIONS, ...(editingUser.permissions || {}) },
                ...editingUser,
                password: "",
            });
        }
    }, [editingUser, form]);

    const saveUser = async () => {
        const value = await form.validateFields();
        const userValue = { ...value };
        delete userValue.credits;
        const permissions = userValue.role === "admin" ? ADMIN_USER_PERMISSIONS : { ...DEFAULT_USER_PERMISSIONS, ...(userValue.permissions || {}) };
        await saveAdminUser({ ...editingUser, ...userValue, permissions, password: value.password || undefined });
        setEditingUser(null);
    };

    const togglePermission = (user: AdminUser, key: keyof UserPermissions, checked: boolean) => {
        const current = resolveRowPermissions(user);
        void updateUserPermissions(user.id, { ...current, [key]: checked });
    };

    const saveCredits = async () => {
        if (!editingUser?.id) return;
        await adjustCredits(editingUser.id, form.getFieldValue("credits") || 0);
    };

    const columns: ProColumns<AdminUser>[] = [
        {
            title: "用户",
            dataIndex: "username",
            width: 210,
            render: (_, item) => (
                <Flex align="center" gap={10} style={{ minWidth: 0 }}>
                    <Avatar src={item.avatarUrl || undefined}>{(item.displayName || item.username || "U").slice(0, 1).toUpperCase()}</Avatar>
                    <Flex vertical style={{ minWidth: 0 }}>
                        <Typography.Text strong ellipsis>
                            {item.displayName || item.username}
                        </Typography.Text>
                        <Typography.Text type="secondary" ellipsis>
                            {item.username}
                        </Typography.Text>
                    </Flex>
                </Flex>
            ),
        },
        {
            title: "角色",
            dataIndex: "role",
            width: 84,
            render: (_, item) => <Tag color={item.role === "admin" ? "gold" : "default"}>{item.role === "admin" ? "管理员" : "普通用户"}</Tag>,
        },
        {
            title: "状态",
            dataIndex: "status",
            width: 72,
            render: (_, item) => <Tag color={item.status === "ban" ? "red" : "green"}>{item.status === "ban" ? "禁用" : "正常"}</Tag>,
        },
        ...PERMISSION_ITEMS.map<ProColumns<AdminUser>>((perm) => ({
            title: (
                <Tooltip title={perm.tip}>
                    <span style={{ cursor: "help" }}>{perm.label}</span>
                </Tooltip>
            ),
            key: `perm_${perm.key}`,
            width: perm.width,
            align: "center",
            render: (_, item) => {
                const isAdmin = item.role === "admin";
                const perms = resolveRowPermissions(item);
                const checked = Boolean(perms[perm.key]);
                return (
                    <Tooltip title={isAdmin ? "管理员默认拥有全部权限" : perm.tip}>
                        <Switch
                            size="small"
                            checked={checked}
                            disabled={isAdmin}
                            loading={updatingPermissionUserId === item.id}
                            onChange={(nextChecked) => togglePermission(item, perm.key, nextChecked)}
                        />
                    </Tooltip>
                );
            },
        })),
        {
            title: "算力点",
            dataIndex: "credits",
            width: 82,
            render: (_, item) => <Typography.Text>{item.credits}</Typography.Text>,
        },
        {
            title: "最近登录",
            dataIndex: "lastLoginAt",
            width: 156,
            render: (_, item) => <Typography.Text type="secondary">{item.lastLoginAt ? dayjs(item.lastLoginAt).format("YYYY-MM-DD HH:mm") : "-"}</Typography.Text>,
        },
        {
            title: "操作",
            key: "actions",
            width: 84,
            fixed: "right",
            render: (_, item) => (
                <Space size={4}>
                    <Tooltip title="编辑">
                        <Button type="text" size="small" icon={<EditOutlined />} onClick={() => setEditingUser(item)} />
                    </Tooltip>
                    <Tooltip title="删除">
                        <Button danger type="text" size="small" icon={<DeleteOutlined />} onClick={() => setDeletingUser(item)} />
                    </Tooltip>
                </Space>
            ),
        },
    ];

    return (
        <main style={{ padding: 24 }}>
            <Flex vertical gap={16}>
                <Card
                    variant="borderless"
                    loading={isLoadingPolicy && !teamAuthPolicy}
                    title={
                        <Space>
                            <SafetyCertificateOutlined />
                            <span>局域网团队登录与权限操控板</span>
                            <Tag color={teamAuthPolicy?.requireLogin ? "green" : "default"}>
                                {teamAuthPolicy?.requireLogin ? "团队登录模式已开启" : "单机免密模式"}
                            </Tag>
                        </Space>
                    }
                >
                    <Flex vertical gap={12}>
                        <Row gutter={[24, 12]} align="middle">
                            <Col xs={24} md={12}>
                                <Flex align="center" justify="space-between" gap={12}>
                                    <div>
                                        <Typography.Text strong>强制独立账号密码登录</Typography.Text>
                                        <div>
                                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                                开启后关闭默认免密登录，局域网内每台电脑需使用独立账号登录；各自独立保留个人 API Key 与渠道配置。
                                            </Typography.Text>
                                        </div>
                                    </div>
                                    <Tooltip title={teamAuthPolicy?.envForced ? "当前由环境变量 REQUIRE_LOGIN=true 强制开启" : undefined}>
                                        <Switch
                                            checked={Boolean(teamAuthPolicy?.requireLogin)}
                                            disabled={Boolean(teamAuthPolicy?.envForced)}
                                            loading={isSavingPolicy}
                                            onChange={(checked) => void saveTeamAuthPolicy({ requireLogin: checked })}
                                        />
                                    </Tooltip>
                                </Flex>
                            </Col>
                            <Col xs={24} md={12}>
                                <Flex align="center" justify="space-between" gap={12}>
                                    <div>
                                        <Typography.Text strong>允许成员自助注册</Typography.Text>
                                        <div>
                                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                                5 人局域网团队建议关闭自助注册，由管理员在下方统一新增账号并分配权限。
                                            </Typography.Text>
                                        </div>
                                    </div>
                                    <Switch
                                        checked={teamAuthPolicy?.allowRegister !== false}
                                        loading={isSavingPolicy}
                                        onChange={(checked) => void saveTeamAuthPolicy({ allowRegister: checked })}
                                    />
                                </Flex>
                            </Col>
                        </Row>
                    </Flex>
                </Card>

                <Card variant="borderless">
                    <Form layout="vertical">
                        <Row gutter={16} align="bottom">
                            <Col flex="360px">
                                <Form.Item label="关键词">
                                    <Input.Search
                                        value={keywordText}
                                        placeholder="搜索用户名、昵称、邮箱或 Linux.do ID"
                                        allowClear
                                        enterButton={<SearchOutlined />}
                                        onSearch={() => searchUsers(keywordText)}
                                        onChange={(event) => setKeywordText(event.target.value)}
                                    />
                                </Form.Item>
                            </Col>
                            <Col flex="none">
                                <Form.Item>
                                    <Space>
                                        <Button
                                            onClick={() => {
                                                setKeywordText("");
                                                resetFilters();
                                            }}
                                        >
                                            重置
                                        </Button>
                                        <Button type="primary" icon={<ReloadOutlined />} onClick={() => searchUsers(keywordText)}>
                                            查询
                                        </Button>
                                    </Space>
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Card>
                <ProTable<AdminUser>
                    rowKey="id"
                    columns={columns}
                    dataSource={users}
                    loading={isLoading}
                    search={false}
                    defaultSize="middle"
                    tableLayout="fixed"
                    scroll={{ x: 1160 }}
                    cardProps={{ variant: "borderless" }}
                    headerTitle={
                        <Space>
                            <Typography.Text strong>团队成员与权限矩阵</Typography.Text>
                            <Tag>{total} 人</Tag>
                        </Space>
                    }
                    options={{ density: true, setting: true, reload: () => void refreshUsers() }}
                    toolBarRender={() => [
                        <Button key="add" type="primary" icon={<PlusOutlined />} onClick={() => setEditingUser({ role: "user", status: "active", permissions: { ...DEFAULT_USER_PERMISSIONS } })}>
                            新增成员
                        </Button>,
                    ]}
                    pagination={{
                        current: page,
                        pageSize,
                        total,
                        showSizeChanger: true,
                        pageSizeOptions: [10, 20, 50, 100],
                        showTotal: (value) => `共 ${value} 人`,
                        onChange: (nextPage, nextPageSize) => (nextPageSize !== pageSize ? changePageSize(nextPageSize) : changePage(nextPage)),
                    }}
                />
            </Flex>

            <Modal title={editingUser?.id ? "编辑用户" : "新增用户"} open={Boolean(editingUser)} width={680} onCancel={() => setEditingUser(null)} onOk={() => void saveUser()} okText="保存" cancelText="取消" destroyOnHidden>
                <Form form={form} layout="vertical" requiredMark={false}>
                    <Typography.Text strong>基础信息</Typography.Text>
                    <Row gutter={14}>
                        <Col span={12}>
                            <Form.Item name="username" label="用户名" rules={[{ required: true, message: "请输入用户名" }]}>
                                <Input />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="password" label={editingUser?.id ? "新密码" : "密码"} rules={editingUser?.id ? [] : [{ required: true, message: "请输入密码" }]}>
                                <Input.Password autoComplete="new-password" />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="displayName" label="昵称">
                                <Input />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="email" label="邮箱">
                                <Input />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="role" label="角色" rules={[{ required: true, message: "请选择角色" }]}>
                                <Select options={roleOptions} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="status" label="状态" rules={[{ required: true, message: "请选择状态" }]}>
                                <Select options={statusOptions} />
                            </Form.Item>
                        </Col>
                    </Row>
                    {editingRole !== "admin" ? (
                        <>
                            <Divider style={{ margin: "4px 0 16px" }} />
                            <Typography.Text strong>成员权限配置</Typography.Text>
                            <Row gutter={[14, 8]} style={{ marginTop: 12 }}>
                                {PERMISSION_ITEMS.map((perm) => (
                                    <Col span={12} key={perm.key}>
                                        <Flex align="center" justify="space-between" gap={8}>
                                            <Tooltip title={perm.tip}>
                                                <span>{perm.label}</span>
                                            </Tooltip>
                                            <Form.Item name={["permissions", perm.key]} valuePropName="checked" noStyle>
                                                <Switch size="small" />
                                            </Form.Item>
                                        </Flex>
                                    </Col>
                                ))}
                            </Row>
                        </>
                    ) : (
                        <Typography.Text type="secondary" style={{ display: "block", marginBottom: 12, fontSize: 12 }}>
                            管理员默认拥有所有团队资产库、显卡算力与外网分享审批权限。
                        </Typography.Text>
                    )}
                    {editingUser?.id ? (
                        <>
                            <Divider style={{ margin: "4px 0 16px" }} />
                            <Typography.Text strong>算力点调整</Typography.Text>
                            <Row gutter={14}>
                                <Col span={12}>
                                    <Form.Item label="算力点">
                                        <Space.Compact style={{ width: "100%" }}>
                                            <Form.Item name="credits" noStyle>
                                                <InputNumber min={0} step={0.01} precision={2} style={{ width: "100%" }} />
                                            </Form.Item>
                                            <Button onClick={() => void saveCredits()}>调整</Button>
                                        </Space.Compact>
                                    </Form.Item>
                                </Col>
                            </Row>
                        </>
                    ) : null}
                </Form>
            </Modal>

            <Modal
                title="删除用户"
                open={Boolean(deletingUser)}
                onCancel={() => setDeletingUser(null)}
                onOk={async () => {
                    if (!deletingUser) return;
                    await deleteUser(deletingUser.id);
                    setDeletingUser(null);
                }}
                okText="删除"
                okButtonProps={{ danger: true }}
                cancelText="取消"
            >
                确定删除「{deletingUser?.displayName || deletingUser?.username}」吗？删除后该账号将无法继续登录。
            </Modal>
        </main>
    );
}
