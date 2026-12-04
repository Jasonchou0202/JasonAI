import { useEffect, useRef, useState } from "react";
import type {
  Api,
  Sale,
  Totals,
  CustomerTask as TaskRecord,
} from "../domain/model";
import { cloudApi } from "./cloud";
import { message } from "../components/ui";
import {
  commitMutation,
  mutationStorageKey,
  readPendingMutation,
  type PendingMutation,
} from "./pending-mutation";

export type CustomerMode = "demo" | "cloud";
export interface Customer {
  archivedAt?: string | null;
  id: string;
  name: string;
  mergedInto: string | null;
  revision: number;
  aliases?: string[];
  profile?: import("../domain/profile").CustomerProfile;
}
export type CustomerTask = TaskRecord;
export type TaskInput = Pick<
  CustomerTask,
  "customerId" | "at" | "title" | "feedback" | "nextAction" | "reminder"
>;
export interface CustomerProduct {
  name: string;
  profit: number;
  count: number;
}
export interface CustomerDetail {
  customer: Customer;
  aliases: string[];
  totals: Totals;
  products: CustomerProduct[];
  sales: Sale[];
}
export interface CustomerRank {
  pendingTaskCount: number;
  rank: number;
  customerId: string;
  name: string;
  aliases: string[];
  products: CustomerProduct[];
  totals: Totals;
}
export interface CustomerRankingData {
  items: CustomerRank[];
  unassigned: Totals;
  totals: Totals;
}
export const apiMode = (api: Api): CustomerMode =>
  api === cloudApi ? "cloud" : "demo";
export function customerRoot(
  customers: readonly Customer[],
  id: string,
): string {
  const byId = new Map(customers.map((c) => [c.id, c]));
  const seen = new Set<string>();
  while (byId.get(id)?.mergedInto && !seen.has(id)) {
    seen.add(id);
    id = byId.get(id)!.mergedInto!;
  }
  return id;
}
const offset = 8 * 60 * 60 * 1000;
/** All wall-clock values belong to Beijing, regardless of the device timezone. */
export function beijingInput(iso = new Date().toISOString()): string {
  const time = Date.parse(iso);
  return Number.isFinite(time)
    ? new Date(time + offset).toISOString().slice(0, 16)
    : "";
}
export const beijingDay = (iso = new Date().toISOString()) =>
  beijingInput(iso).slice(0, 10);
export const currentMonth = () => beijingDay().slice(0, 7);
export function beijingToUTC(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new Error("请选择有效的北京时间");
  const time = Date.parse(`${value}:00+08:00`);
  if (
    !Number.isFinite(time) ||
    beijingInput(new Date(time).toISOString()) !== value
  )
    throw new Error("请选择有效的北京时间");
  return new Date(time).toISOString();
}
export function shiftMonth(month: string, amount: number): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 7);
}
export function dayPlus(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
export function calendarDays(month: string): string[] {
  const first = `${month}-01`;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  const start = dayPlus(first, -((weekday + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => dayPlus(start, i));
}
export type TaskTone = "complete" | "urgent" | "pending";
export function taskTone(task: CustomerTask, now = Date.now()): TaskTone {
  if (task.completedAt) return "complete";
  if (Date.parse(task.at) < now) return "pending";
  const day = beijingDay(new Date(now).toISOString());
  return beijingDay(task.at) <= dayPlus(day, 1) ? "urgent" : "pending";
}
export function taskStatus(task: CustomerTask, now = Date.now()): string {
  if (task.deletedAt) return "已删除";
  if (task.completedAt) return "已完成";
  if (Date.parse(task.at) < now) return "已逾期";
  const day = beijingDay(new Date(now).toISOString());
  const at = beijingDay(task.at);
  return at === day ? "今日待办" : at === dayPlus(day, 1) ? "明日待办" : "待办";
}
export function useCustomerQuery<T>(
  api: Api,
  action: string,
  payload: unknown,
  version: number,
  refresh = 0,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const encoded = JSON.stringify(payload);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError("");
    setLoading(true);
    api
      .call<T>(action, JSON.parse(encoded))
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, action, encoded, version, refresh]);
  return { data, error, loading };
}
export function readLocal<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}
export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error("浏览器无法保留草稿，请保持页面打开并允许本机存储后重试");
  }
}
export function removeLocal(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* A successful request stays successful. */
  }
}
const mutationLocks = new Set<string>();
export { isRejectedMutation } from "./pending-mutation";
/** Persist the exact request before sending. An uncertain response is retried verbatim. */
export function useCustomerMutation(
  api: Api,
  mode: CustomerMode,
  scope: string,
) {
  const key = mutationStorageKey(mode, scope);
  const pending = useRef<PendingMutation | undefined>(readPendingMutation(readLocal(key)));
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingOp, setPendingOp] = useState(pending.current);
  const [hasPending, setHasPending] = useState(Boolean(pending.current));
  function sync() {
    const stored = readPendingMutation(readLocal(key));
    pending.current = stored;
    setPendingOp(stored);
    setHasPending(Boolean(stored));
  }
  useEffect(() => {
    sync();
    setError("");
  }, [key, api]);
  const io = {
    read: () => readLocal<PendingMutation>(key) || pending.current,
    write: (value: PendingMutation) => writeLocal(key, value),
    remove: () => removeLocal(key),
  };
  async function execute(opts: {
    action: string;
    payload: Record<string, unknown>;
    requestId: string;
    retry?: boolean;
  }) {
    if (lock.current || mutationLocks.has(key)) return false;
    lock.current = true;
    mutationLocks.add(key);
    setBusy(true);
    setError("");
    try {
      const result = await commitMutation(io, {
        ...opts,
        call: (action, body) => api.call(action, body),
      });
      sync();
      if (!result.ok) {
        setError(message(new Error(result.error)));
        return false;
      }
      return true;
    } catch (e) {
      sync();
      setError(message(e));
      return false;
    } finally {
      mutationLocks.delete(key);
      lock.current = false;
      setBusy(false);
    }
  }
  async function run(action: string, payload: Record<string, unknown>) {
    return execute({ action, payload, requestId: crypto.randomUUID() });
  }
  /** 原样重放尚未确认的请求（同一 requestId）。 */
  async function retry() {
    return execute({ retry: true, action: "", payload: {}, requestId: "" });
  }
  /** 清掉尚未确认的请求。清不掉时返回 false，避免接着用新内容再写一笔。 */
  function abandon() {
    if (lock.current || mutationLocks.has(key)) return false;
    removeLocal(key);
    sync();
    if (pending.current) {
      setError("浏览器无法清除上次保存记录，请重试上次保存");
      return false;
    }
    setError("");
    return true;
  }
  return { run, retry, abandon, busy, error, hasPending, pending: pendingOp };
}
export type SalesView = "month" | "recent" | "all";
/** 某笔成交是否在所选范围内。近 3 个月 = 本月和前两个月，不含未来月份。 */
export function inSalesView(
  view: SalesView,
  date: string,
  month: string,
  thisMonth: string,
): boolean {
  const m = date.slice(0, 7);
  if (view === "all") return true;
  if (view === "recent")
    return m >= shiftMonth(thisMonth, -2) && m <= thisMonth;
  return m === month;
}
/** 没带月份进入客户详情时的默认范围：本月 → 近 3 个月 → 全部 */
export function defaultSalesView(
  sales: { date: string }[],
  thisMonth: string,
): SalesView {
  if (sales.some((s) => inSalesView("month", s.date, thisMonth, thisMonth)))
    return "month";
  if (sales.some((s) => inSalesView("recent", s.date, thisMonth, thisMonth)))
    return "recent";
  return "all";
}
export function salesViewFallbackHint(view: SalesView): string {
  if (view === "recent") return "本月暂无成交，已为你显示近 3 个月";
  if (view === "all") return "本月和近 3 个月暂无成交，已为你显示全部";
  return "";
}
