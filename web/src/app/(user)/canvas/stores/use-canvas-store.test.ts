import assert from "node:assert/strict";
import test from "node:test";

import { useUserStore } from "@/stores/use-user-store";

test("useCanvasStore hydrates local projects and chatSessions without useUserStore.persist", async () => {
    const storageMap = new Map<string, string>();
    const sampleProject = {
        id: "proj-refresh-1",
        title: "鞋服拍摄画布",
        createdAt: "2026-12-22T07:00:00.000Z",
        updatedAt: "2026-12-22T07:55:00.000Z",
        nodes: [{ id: "node-1", type: "image", position: { x: 0, y: 0 }, width: 400, height: 400, metadata: { storageKey: "server:img-1", content: "/api/files/img-1/content" } }],
        connections: [],
        chatSessions: [{ id: "chat-1", title: "棚拍构图会话", messages: [{ id: "m-1", role: "user", text: "生成 3:4 跑鞋海报", createdAt: "2026-12-22T07:54:00.000Z" }], updatedAt: "2026-12-22T07:55:00.000Z" }],
        activeChatId: "chat-1",
        agentConfig: null,
        autoTitlePending: false,
        backgroundMode: "lines",
        showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 },
        sidePanel: { open: true, width: 280 },
        agentPanel: { open: true, width: 390 },
    };
    storageMap.set(
        "infinite-canvas:canvas_store",
        JSON.stringify({ state: { projects: [sampleProject] }, version: 0 }),
    );

    const listeners = new Map<string, Set<() => void>>();
    const mockStorage = {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, val: string) => { storageMap.set(key, val); },
        removeItem: (key: string) => { storageMap.delete(key); },
    };

    (globalThis as Record<string, unknown>).window = {
        localStorage: mockStorage,
        sessionStorage: mockStorage,
        addEventListener: (event: string, fn: () => void) => {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event)!.add(fn);
        },
    };
    (globalThis as Record<string, unknown>).document = {
        visibilityState: "visible",
        addEventListener: (event: string, fn: () => void) => {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event)!.add(fn);
        },
    };

    assert.equal("persist" in useUserStore, false);
    useUserStore.setState({ token: "", user: null, isReady: false, isLoading: true });

    const { useCanvasStore } = await import("./use-canvas-store");

    // 模拟 ClientRootInit 异步完成 hydrateUser
    setTimeout(() => {
        useUserStore.setState({ token: "", user: null, isReady: true, isLoading: false });
    }, 20);

    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("useCanvasStore hydration timed out")), 1500);
        const check = () => {
            if (useCanvasStore.getState().hydrated) {
                clearTimeout(timeout);
                unsub();
                resolve();
            }
        };
        const unsub = useCanvasStore.subscribe(check);
        check();
    });

    const state = useCanvasStore.getState();
    assert.equal(state.hydrated, true);
    assert.equal(state.projects.length, 1);
    assert.equal(state.projects[0].id, "proj-refresh-1");
    assert.equal(state.projects[0].nodes.length, 1);
    assert.equal(state.projects[0].chatSessions.length, 1);
    assert.equal(state.projects[0].chatSessions[0].id, "chat-1");
    assert.equal(state.projects[0].activeChatId, "chat-1");

    // 非删除路径把 projects 误置空，不应覆写本地存储里的画布
    useCanvasStore.setState({ projects: [] });
    await new Promise((resolve) => setTimeout(resolve, 460));
    const afterAccidentalEmpty = JSON.parse(storageMap.get("infinite-canvas:canvas_store") || "{}") as { state?: { projects?: unknown[] } };
    assert.equal(afterAccidentalEmpty.state?.projects?.length, 1);

    // 恢复后通过显式 deleteProjects 删光项目，允许正常清空本地存储
    useCanvasStore.setState({ projects: [sampleProject as never] });
    useCanvasStore.getState().deleteProjects(["proj-refresh-1"]);
    await new Promise((resolve) => setTimeout(resolve, 460));
    const afterExplicitDelete = JSON.parse(storageMap.get("infinite-canvas:canvas_store") || "{}") as { state?: { projects?: unknown[] } };
    assert.equal(afterExplicitDelete.state?.projects?.length, 0);
});
