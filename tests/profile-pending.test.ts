import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryStore } from "../server/memory-store";
import { execute, type Context } from "../server/service";
import type { Api, Customer } from "../src/domain/model";
import { CustomerProfileEditor } from "../src/components/CustomerProfile";
import {
  UNCONFIRMED_MUTATION,
  commitMutation,
  mutationStorageKey,
  type PendingMutation,
  type MutationIO,
} from "../src/lib/pending-mutation";
import * as B from "../src/miniapp-b2/index";

function memoryIO(initial?: PendingMutation) {
  let value: PendingMutation | undefined = initial;
  const io: MutationIO = {
    read: () => value,
    write: (next) => {
      value = next;
    },
    remove: () => {
      value = undefined;
    },
  };
  return {
    io,
    get value() {
      return value;
    },
  };
}

const profilePayload = (occupation: string) => ({
  id: "c_test",
  revision: 3,
  profile: { occupation, needs: [] as string[] },
});

describe("未确认的客户信息保存", () => {
  it("内容不同时拒绝新请求；重试原样重放；放弃后才用当前内容和新的 requestId", async () => {
    const stored: PendingMutation = {
      action: "customers.profile.save",
      requestId: "req-old",
      payload: profilePayload("律师"),
    };
    const box = memoryIO(stored);
    const calls: { action: string; body: Record<string, unknown> }[] = [];
    const call = async (action: string, body: Record<string, unknown>) => {
      calls.push({ action, body });
    };
    const blocked = await commitMutation(box.io, {
      action: "customers.profile.save",
      payload: profilePayload("医生"),
      requestId: "req-new",
      call,
    });
    expect(blocked).toEqual({ ok: false, error: UNCONFIRMED_MUTATION });
    expect(calls).toEqual([]);
    expect(box.value).toEqual(stored);

    const retry = await commitMutation(box.io, {
      action: "customers.profile.save",
      payload: profilePayload("医生"),
      requestId: "req-ignored",
      retry: true,
      call,
    });
    expect(retry.ok).toBe(true);
    expect(calls).toEqual([{ action: "customers.profile.save", body: { ...profilePayload("律师"), requestId: "req-old" } }]);
    expect(box.value).toBeUndefined();

    calls.length = 0;
    box.io.write(stored);
    const abandoned = await commitMutation(box.io, {
      action: "customers.profile.save",
      payload: profilePayload("医生"),
      requestId: "req-new",
      abandon: true,
      call,
    });
    expect(abandoned.ok).toBe(true);
    expect(calls).toEqual([{ action: "customers.profile.save", body: { ...profilePayload("医生"), requestId: "req-new" } }]);
    expect(box.value).toBeUndefined();
  });

  it("不确定失败留着原请求；明确拒绝则清掉，避免卡死", async () => {
    const box = memoryIO();
    const calls: string[] = [];
    const failed = await commitMutation(box.io, {
      action: "customers.profile.save",
      payload: profilePayload("律师"),
      requestId: "req-net",
      call: async () => {
        calls.push("net");
        throw new Error("Failed to fetch");
      },
    });
    expect(failed).toMatchObject({ ok: false, error: "Failed to fetch" });
    expect(box.value?.requestId).toBe("req-net");
    const again = await commitMutation(box.io, {
      action: "customers.profile.save",
      payload: profilePayload("医生"),
      requestId: "req-other",
      call: async () => {
        calls.push("other");
      },
    });
    expect(again.ok).toBe(false);
    expect(calls).toEqual(["net"]);
    expect(box.value?.requestId).toBe("req-net");

    const rejected = await commitMutation(box.io, {
      retry: true,
      action: "",
      payload: {},
      requestId: "",
      call: async () => {
        throw new Error("客户已在另一处修改，请刷新后重试");
      },
    });
    expect(rejected.ok).toBe(false);
    expect(box.value).toBeUndefined();
  });

  it("服务端对同一 requestId 只记一次；新的 requestId 才会再写一版", async () => {
    const hash = async (s: string) => createHash("sha256").update(s).digest("hex");
    const ctx: Context = { uid: "owner", ownerUid: "owner", hash, now: () => "2026-12-04T04:00:00.000Z" };
    const store = new MemoryStore();
    await execute(store, ctx, "sales.create", {
      requestId: "sale-pend",
      sale: { productId: "", productName: "Plus 会员", customer: "示例客户", date: "2026-12-01", revenue: 1000, cost: 100, note: "" },
    });
    const c = ((await execute(store, ctx, "customers.list", {})) as Customer[])[0];
    const payload = { id: c.id, revision: c.revision, requestId: "profile-once", profile: { occupation: "律师", needs: ["Agent 学习"] } };
    const first = (await execute(store, ctx, "customers.profile.save", payload)) as Customer;
    const second = (await execute(store, ctx, "customers.profile.save", payload)) as Customer;
    expect(second).toEqual(first);
    expect(first.revision).toBe(c.revision + 1);
    const third = (await execute(store, ctx, "customers.profile.save", {
      ...payload,
      requestId: "profile-next",
      revision: first.revision,
      profile: { occupation: "医生", needs: ["Agent 学习"] },
    })) as Customer;
    expect(third.revision).toBe(first.revision + 1);
    expect(third.profile?.occupation).toBe("医生");
  });
});

describe("网页客户信息：有未确认保存时给出重试和放弃", () => {
  it("本机留着上次请求时显示两个操作；没有时不显示", () => {
    const mem = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => mem.set(k, String(v)),
        removeItem: (k: string) => mem.delete(k),
      },
    });
    const api = { call: async () => ({}) } as Api;
    const customer = { id: "c_demo", name: "示例客户", mergedInto: null, revision: 1 };
    const key = mutationStorageKey("demo", "profile-c_demo");
    const view = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);
    const plain = view(createElement(CustomerProfileEditor, { api, customer, onSaved: () => {} }));
    expect(plain).not.toContain("重试上次保存");
    expect(plain).toContain("编辑客户信息和需求");
    mem.set(key, JSON.stringify({
      action: "customers.profile.save",
      requestId: "req-old",
      payload: { id: "c_demo", revision: 1, profile: { needs: [] } },
    }));
    const blocked = view(createElement(CustomerProfileEditor, { api, customer, onSaved: () => {} }));
    expect(blocked).toContain("重试上次保存");
    expect(blocked).toContain("放弃上次，用当前内容保存");
    expect(blocked).toContain("上一次保存的结果尚未确认");
  });
});

describe("小程序客户信息保存与账号类型顺序", () => {
  it("分包里的账号类型顺序是 Pro、Max、Ultra", () => {
    expect([...B.CLAUDE_TYPES]).toEqual(["Claude Pro", "Claude Max", "Claude Ultra"]);
    const src = readFileSync("miniprogram/pkg2/lib/b2.js", "utf8");
    const mod = { exports: {} as { CLAUDE_TYPES: string[] } };
    vm.runInNewContext(src, { module: mod, exports: mod.exports, console });
    expect(mod.exports.CLAUDE_TYPES).toEqual(["Claude Pro", "Claude Max", "Claude Ultra"]);
    const wxml = readFileSync("miniprogram/pkg2/customer/detail.wxml", "utf8");
    expect(wxml).toContain('wx:for="{{types}}"');
    expect(wxml).toContain("重试上次保存");
    expect(wxml).toContain("放弃上次，用当前内容保存");
  });

  it("页面：不同内容不能直接保存，重试不换 requestId，放弃才用当前职业", async () => {
    const calls: { action: string; payload: Record<string, unknown> }[] = [];
    let fail: Error | null = null;
    const draftMem = new Map<string, unknown>();
    const draft = {
      read: (k: string) => draftMem.get(k) ?? null,
      write: (k: string, v: unknown) => draftMem.set(k, v),
      remove: (k: string) => draftMem.delete(k),
    };
    const ui = {
      me: () => Promise.resolve({ admin: false, invoices: false }),
      call: (action: string, payload: Record<string, unknown>) => {
        calls.push({ action, payload });
        if (action === "customers.profile.save" && fail) return Promise.reject(fail);
        if (action === "customers.detail") {
          return Promise.resolve({
            customer: { id: "c_test", name: "示例客户", revision: 4, profile: { occupation: "律师", needs: [] } },
            aliases: ["示例客户"],
            sales: [],
          });
        }
        if (action === "customers.list") return Promise.resolve([]);
        return Promise.resolve({ id: "c_test", revision: 4 });
      },
      run: (page: { data: { busy: boolean }; setData: (p: Record<string, unknown>) => void }, fn: () => Promise<unknown>) => {
        if (page.data.busy) return Promise.resolve(null);
        page.setData({ busy: true, error: "" });
        return Promise.resolve()
          .then(fn)
          .then((r) => {
            page.setData({ busy: false });
            return r ?? true;
          })
          .catch((e: Error) => {
            page.setData({ busy: false, error: (e && e.message) || "云端操作未完成，请稍后重试" });
            return null;
          });
      },
    };
    let def: Record<string, unknown> | undefined;
    vm.runInNewContext(readFileSync("miniprogram/pkg2/customer/detail.js", "utf8"), {
      require: (p: string) => {
        if (p.includes("ui")) return ui;
        if (p.includes("b2")) return B;
        if (p.includes("draft")) return draft;
        throw new Error("unexpected " + p);
      },
      Page: (d: Record<string, unknown>) => {
        def = d;
      },
      console,
    });
    const page: Record<string, any> = {
      data: { ...(def!.data as object) },
      setData(patch: Record<string, unknown>) {
        Object.assign(this.data, patch);
      },
    };
    for (const [k, v] of Object.entries(def!)) if (typeof v === "function") page[k] = v.bind(page);
    expect(page.data.types).toEqual(["Claude Pro", "Claude Max", "Claude Ultra"]);
    page.onLoad({ id: "c_test" });
    page.detail = { customer: { id: "c_test", revision: 3, name: "示例客户" } };
    page.setData({
      view: "all",
      editing: true,
      profile: { occupation: "律师", needs: [], needNote: "", payment: "", claudeAccounts: [] },
      form: { occupation: "医生", needNote: "", payment: "", needs: [], newNeed: "", showClaude: false, accounts: [] },
    });
    const key = B.mutationStorageKey("cloud", "profile-c_test");
    const pending = {
      action: "customers.profile.save",
      requestId: "req-old",
      payload: profilePayload("律师"),
    };
    draft.write(key, pending);
    page.syncPending();
    expect(page.data.hasPending).toBe(true);

    await page.saveProfile();
    expect(calls.filter((c) => c.action === "customers.profile.save")).toEqual([]);
    expect(page.data.error).toBe(UNCONFIRMED_MUTATION);
    expect(draft.read(key)).toMatchObject({ requestId: "req-old" });

    await page.retryProfile();
    const retried = calls.filter((c) => c.action === "customers.profile.save");
    expect(retried).toEqual([{ action: "customers.profile.save", payload: { ...profilePayload("律师"), requestId: "req-old" } }]);
    expect(page.data.hasPending).toBe(false);
    expect(draft.read(key)).toBeNull();

    calls.length = 0;
    page.detail = { customer: { id: "c_test", revision: 3, name: "示例客户" } };
    page.setData({ editing: true, form: { occupation: "医生", needNote: "", payment: "", needs: [], newNeed: "", showClaude: false, accounts: [] } });
    draft.write(key, pending);
    page.syncPending();
    await page.abandonProfile();
    const abandoned = calls.filter((c) => c.action === "customers.profile.save");
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0].payload.profile).toEqual({ occupation: "医生", needs: [] });
    expect(abandoned[0].payload.requestId).not.toBe("req-old");
    expect(String(abandoned[0].payload.requestId)).toMatch(/^mp-/);
    expect(draft.read(key)).toBeNull();

    calls.length = 0;
    fail = new Error("Failed to fetch");
    page.detail = { customer: { id: "c_test", revision: 3, name: "示例客户" } };
    page.setData({ editing: true, busy: false, form: { occupation: "律师", needNote: "", payment: "", needs: [], newNeed: "", showClaude: false, accounts: [] } });
    await page.saveProfile();
    expect(page.data.hasPending).toBe(true);
    const kept = draft.read(key) as PendingMutation;
    expect(kept.requestId).toBe(calls.find((c) => c.action === "customers.profile.save")?.payload.requestId);
    fail = null;
    const before = calls.filter((c) => c.action === "customers.profile.save").length;
    await page.retryProfile();
    const replay = calls.filter((c) => c.action === "customers.profile.save").slice(before);
    expect(replay[0].payload.requestId).toBe(kept.requestId);

    fail = new Error("客户已在另一处修改，请刷新后重试");
    page.detail = { customer: { id: "c_test", revision: 5, name: "示例客户" } };
    page.setData({ editing: true, busy: false, hasPending: false });
    draft.remove(key);
    await page.saveProfile();
    expect(page.data.error).toContain("另一处");
    expect(page.data.hasPending).toBe(false);
    expect(draft.read(key)).toBeNull();
  });
});
