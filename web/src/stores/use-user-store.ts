"use client";

import { create } from "zustand";

import {
    AUTH_TOKEN_KEY,
    autoLogin,
    changeMyPassword,
    fetchCurrentUser,
    login,
    register,
    type AuthPayload,
    type AuthUser,
    type ChangePasswordPayload,
} from "@/services/api/auth";

function readTokenFromStorage(storage: Storage): string {
    try {
        const raw = storage.getItem(AUTH_TOKEN_KEY);
        if (!raw) return "";
        // 兼容旧版 zustand persist 写入的 {"state":{"token":"..."},"version":0}
        if (raw.startsWith("{")) {
            const parsed = JSON.parse(raw) as { state?: { token?: string }; token?: string };
            return (parsed.state?.token || parsed.token || "").trim();
        }
        return raw.trim();
    } catch {
        return "";
    }
}

function readStoredSession(): { token: string; remember: boolean } {
    if (typeof window === "undefined") return { token: "", remember: true };
    const persistent = readTokenFromStorage(window.localStorage);
    if (persistent) return { token: persistent, remember: true };
    const sessionOnly = readTokenFromStorage(window.sessionStorage);
    if (sessionOnly) return { token: sessionOnly, remember: false };
    return { token: "", remember: true };
}

function writeStoredToken(token: string, remember: boolean) {
    if (typeof window === "undefined") return;
    try {
        if (!token) {
            window.localStorage.removeItem(AUTH_TOKEN_KEY);
            window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
            return;
        }
        const payload = JSON.stringify({ state: { token }, version: 0 });
        if (remember) {
            window.localStorage.setItem(AUTH_TOKEN_KEY, payload);
            window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
        } else {
            window.sessionStorage.setItem(AUTH_TOKEN_KEY, payload);
            window.localStorage.removeItem(AUTH_TOKEN_KEY);
        }
    } catch {
        // 忽略隐私模式下 storage 不可用
    }
}

type UserStore = {
    token: string;
    remember: boolean;
    user: AuthUser | null;
    isReady: boolean;
    isLoading: boolean;
    setSession: (token: string, user: AuthUser, remember?: boolean) => void;
    clearSession: () => void;
    hydrateUser: () => Promise<void>;
    login: (payload: AuthPayload) => Promise<AuthUser>;
    register: (payload: AuthPayload) => Promise<AuthUser>;
    changePassword: (payload: ChangePasswordPayload) => Promise<void>;
};

export const useUserStore = create<UserStore>()((set, get) => ({
    token: "",
    remember: true,
    user: null,
    isReady: false,
    isLoading: false,
    setSession: (token, user, remember = true) => {
        writeStoredToken(token, remember);
        set({ token, remember, user, isReady: true });
    },
    clearSession: () => {
        writeStoredToken("", false);
        set({ token: "", user: null, isReady: true });
    },
    hydrateUser: async () => {
        const stored = readStoredSession();
        const token = get().token || stored.token;
        const remember = get().token ? get().remember : stored.remember;
        if (!token) {
            // 去掉登录墙：免密登录（后端签发默认 admin token），团队登录模式开启时后端会拒签并进入登录页。
            try {
                const session = await autoLogin();
                writeStoredToken(session.token, true);
                set({ token: session.token, remember: true, user: session.user, isReady: true });
            } catch {
                set({ token: "", user: null, isReady: true });
            }
            return;
        }
        set({ token, remember, isLoading: true });
        try {
            const user = await fetchCurrentUser(token);
            if (user.role === "guest") {
                writeStoredToken("", false);
                set({ token: "", user: null, isReady: true, isLoading: false });
                return;
            }
            set({ token, remember, user, isReady: true, isLoading: false });
        } catch {
            writeStoredToken("", false);
            set({ token: "", user: null, isReady: true, isLoading: false });
        }
    },
    login: async (payload) => {
        const remember = payload.remember !== false;
        set({ isLoading: true });
        try {
            const session = await login({ ...payload, remember });
            writeStoredToken(session.token, remember);
            set({ token: session.token, remember, user: session.user, isReady: true, isLoading: false });
            return session.user;
        } catch (error) {
            set({ isLoading: false });
            throw error;
        }
    },
    register: async (payload) => {
        const remember = payload.remember !== false;
        set({ isLoading: true });
        try {
            const session = await register(payload);
            writeStoredToken(session.token, remember);
            set({ token: session.token, remember, user: session.user, isReady: true, isLoading: false });
            return session.user;
        } catch (error) {
            set({ isLoading: false });
            throw error;
        }
    },
    changePassword: async (payload) => {
        const token = get().token;
        if (!token) throw new Error("请先登录");
        const remember = get().remember;
        const session = await changeMyPassword(payload, token);
        writeStoredToken(session.token, remember);
        set({ token: session.token, user: session.user });
    },
}));
