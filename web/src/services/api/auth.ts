import { apiGet, apiPost } from "@/services/api/request";

export const AUTH_TOKEN_KEY = "infinite-canvas-auth-token-v1";
export const AUTH_REMEMBER_PREF_KEY = "infinite-canvas-auth-remember-pref-v1";

export type UserRole = "guest" | "user" | "admin";

export type UserPermissions = {
    canUploadTeamAsset: boolean;
    canCurateTeamAsset: boolean;
    canDeleteTeamAsset: boolean;
    canUseLocalGPU: boolean;
    canRequestExternalShare: boolean;
};

export const DEFAULT_USER_PERMISSIONS: UserPermissions = {
    canUploadTeamAsset: true,
    canCurateTeamAsset: false,
    canDeleteTeamAsset: false,
    canUseLocalGPU: true,
    canRequestExternalShare: true,
};

export const ADMIN_USER_PERMISSIONS: UserPermissions = {
    canUploadTeamAsset: true,
    canCurateTeamAsset: true,
    canDeleteTeamAsset: true,
    canUseLocalGPU: true,
    canRequestExternalShare: true,
};

export type AuthUser = {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    role: UserRole;
    credits: number;
    permissions?: UserPermissions;
    createdAt: string;
    updatedAt: string;
};

export type AuthSession = {
    token: string;
    user: AuthUser;
};

export type AuthPayload = {
    username: string;
    password: string;
    remember?: boolean;
};

export type ChangePasswordPayload = {
    oldPassword: string;
    newPassword: string;
};

export async function login(payload: AuthPayload) {
    return apiPost<AuthSession>("/api/auth/login", payload);
}

export async function autoLogin() {
    return apiPost<AuthSession>("/api/auth/auto-login", {});
}

export async function register(payload: AuthPayload) {
    return apiPost<AuthSession>("/api/auth/register", payload);
}

export async function fetchCurrentUser(token?: string) {
    return apiGet<AuthUser>("/api/auth/me", undefined, token);
}

export async function changeMyPassword(payload: ChangePasswordPayload, token: string) {
    return apiPost<AuthSession>("/api/auth/password", payload, token);
}
