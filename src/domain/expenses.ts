import type { ExpenseRenew } from "./renew";
import { addDays, validDate } from "./dates";
import type { Sale } from "./model";

/** 报销状态：待确认、已驳回、待报销、已报销 */
export type ExpenseStatus =
  | "pending_confirm"
  | "rejected"
  | "pending_reimburse"
  | "reimbursed";

export const BOOKED_STATUSES: readonly ExpenseStatus[] = [
  "pending_reimburse",
  "reimbursed",
];

export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  pending_confirm: "待确认",
  rejected: "已驳回",
  pending_reimburse: "待报销",
  reimbursed: "已报销",
};

export const DEFAULT_CATEGORIES: { id: string; name: string; hint?: string }[] = [
  { id: "cat-hardware", name: "硬件设备" },
  { id: "cat-phone", name: "话费" },
  { id: "cat-transport", name: "交通" },
  { id: "cat-office", name: "办公" },
  { id: "cat-other", name: "其他" },
];

/**
 * 已下线的预设分类：新记录不再可选（记一笔、分类设置里都不出现）。
 * 云端 _settings 里原样保留，不改不删；已有记录照常按 categoryName 显示。
 */
export const RETIRED_CATEGORY_IDS: ReadonlySet<string> = new Set(["cat-software"]);

/** 新记录可选的分类：去掉已删除（archivedAt）和已下线的预设；自定义分类全部保留 */
export function selectableCategories(categories: ExpenseCategory[]): ExpenseCategory[] {
  return categories.filter((c) => !c.archivedAt && !RETIRED_CATEGORY_IDS.has(c.id));
}

/** 凭证：发票、无发票说明、支付凭证（如支付截图） */
export type ReceiptKind = "invoice" | "no_invoice" | "payment";
export const RECEIPT_KINDS: readonly ReceiptKind[] = ["invoice", "no_invoice", "payment"];
export const RECEIPT_KIND_LABEL: Record<ReceiptKind, string> = {
  invoice: "发票",
  no_invoice: "无发票说明",
  payment: "支付凭证",
};
/** 单个文件上限 10MB，一笔最多 9 个 */
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
export const RECEIPT_MAX_FILES = 9;
export const RECEIPT_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export type ReceiptMime = (typeof RECEIPT_MIME)[number];
const EXT_MIME: Record<string, ReceiptMime> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};
export const MIME_EXT: Record<ReceiptMime, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};
export const RECEIPT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";

/** 浏览器给的 type 可能为空（HEIC 常见），按扩展名兜底；不支持的返回 null */
export function receiptMime(name: string, type: string): ReceiptMime | null {
  const t = (type || "").toLowerCase();
  if ((RECEIPT_MIME as readonly string[]).includes(t)) return t as ReceiptMime;
  if (t && t !== "application/octet-stream") return null;
  const ext = (name.split(".").pop() || "").toLowerCase();
  return EXT_MIME[ext] ?? null;
}

export interface ExpenseReceipt {
  /** 云存储 fileID（路径 expenses/<上传人 uid>/…） */
  fileID: string;
  name: string;
  type: ReceiptMime;
  size: number;
  kind: ReceiptKind;
}

/** 有凭证时由凭证推导「有无发票」；旧记录没有凭证，照用原来的 hasInvoice */
export function deriveHasInvoice(receipts: ExpenseReceipt[] | undefined, fallback: boolean): boolean {
  if (!receipts || receipts.length === 0) return fallback;
  return receipts.some((r) => r.kind === "invoice");
}

/** 分成比例文字：1 → 100%，0.6 → 60%，0 → 0%；混合（-1）返回空串 */
export function shareLabel(share: number): string {
  return share >= 0 ? `${Math.round(share * 100)}%` : "";
}

/** 列表里显示的一句话：有凭证按类型计数；旧记录显示有/无发票 */
export function receiptSummary(row: Pick<ExpenseInput, "hasInvoice" | "receipts">): string {
  const list = row.receipts || [];
  if (!list.length) return row.hasInvoice ? "有发票" : "无发票";
  return RECEIPT_KINDS.map((k) => [k, list.filter((r) => r.kind === k).length] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${RECEIPT_KIND_LABEL[k]}${n > 1 ? ` ×${n}` : ""}`)
    .join(" · ");
}

const RECEIPT_NAME_MAX = 120;
/** 校验凭证列表（只校验形状；路径归属由云函数按上传人另查） */
export function validateReceipts(raw: unknown): ExpenseReceipt[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error("凭证格式无效");
  if (raw.length > RECEIPT_MAX_FILES) throw new Error(`凭证最多 ${RECEIPT_MAX_FILES} 个`);
  const seen = new Set<string>();
  return raw.map((r: any) => {
    if (!r || typeof r !== "object") throw new Error("凭证格式无效");
    if (typeof r.fileID !== "string" || !r.fileID || r.fileID.length > 512 || !/^cloud:\/\/[^\s]+\/expenses\/[\w-]+\/[\w.-]+$/.test(r.fileID))
      throw new Error("凭证文件无效");
    if (seen.has(r.fileID)) throw new Error("凭证重复");
    seen.add(r.fileID);
    if (!(RECEIPT_MIME as readonly string[]).includes(r.type)) throw new Error("凭证只支持 PDF 和图片");
    if (!Number.isSafeInteger(r.size) || r.size <= 0 || r.size > RECEIPT_MAX_BYTES) throw new Error("凭证单个不能超过 10MB");
    if (!RECEIPT_KINDS.includes(r.kind)) throw new Error("凭证类型无效");
    const name = typeof r.name === "string" ? r.name.trim().slice(0, RECEIPT_NAME_MAX) : "";
    return { fileID: r.fileID, name: name || "凭证", type: r.type, size: r.size, kind: r.kind };
  });
}

/** 凭证在云存储里的上传人 uid（路径 expenses/<uid>/<文件名>） */
export function receiptUploader(fileID: string): string | null {
  const m = /\/expenses\/([\w-]+)\/[\w.-]+$/.exec(fileID);
  return m ? m[1] : null;
}

export const OWNER_SHARE = 0.6;
export const PARTNER_SHARE = 0.4;
export const OWNER_LABEL = "章鱼哥";
export const PARTNER_LABEL = "周诗懿";

/** 报销起算日：早于此日的报销不入合账，也不能新建或改到此日之前 */
export const EXPENSE_START_DATE = "2026-11-14";
/** 与周诗懿分利润起算日：从此日所在结算段起显示应得、计入分成 */
export const PROFIT_SHARE_START_DATE = "2026-11-21";
/** 半月结算生效月：此月及以后按 1–15 / 16–月末；此前仍按每月三个十天段 */
export const HALF_MONTH_START_MONTH = "2027-01";

/** 该月是否已进入半月结算 */
export function usesHalfMonth(month: string): boolean {
  return month >= HALF_MONTH_START_MONTH;
}

/** 结算段的叫法：生效前「十天」，生效后「半月」 */
export function periodUnit(month: string): "十天" | "半月" {
  return usesHalfMonth(month) ? "半月" : "十天";
}

export function settlementBookTitle(month: string): string {
  return `${periodUnit(month)}合账`;
}

export function currentWageTitle(month: string): string {
  return `当前${periodUnit(month)}应得工资`;
}

export function monthWageSumText(month: string): string {
  return `${Number(month.slice(5))} 月各${periodUnit(month)}应得工资之和`;
}

/** 年度累计：2026 年及以前各段都是十天；2027 年起可能跨过生效月，统一称「各阶段」 */
export function yearWageSumText(yearFrom: string, currentMonth: string): string {
  const unit = currentMonth >= HALF_MONTH_START_MONTH ? "阶段" : "十天";
  return `${yearFrom.slice(0, 4)} 年 ${Number(yearFrom.slice(5))} 月起各${unit}应得工资之和`;
}

export function formatCnDate(date: string, withYear = false): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  return withYear ? `${y} 年 ${m} 月 ${d} 日` : `${m} 月 ${d} 日`;
}

export const PROFIT_SHARE_HINT = `${formatCnDate(PROFIT_SHARE_START_DATE)}起开始分成`;
/** 起算前的段落：利润全归章鱼哥、周诗懿为 0 */
export const PROFIT_SHARE_BEFORE_HINT = `${formatCnDate(PROFIT_SHARE_START_DATE)}前不分成，利润全归${OWNER_LABEL}，${PARTNER_LABEL}为 0`;
/** 分成起算前的结算口径：利润全归章鱼哥，但报销起算日起周诗懿垫付的报销照退 */
export const PROFIT_SHARE_BEFORE_REFUND_HINT = `${formatCnDate(PROFIT_SHARE_START_DATE)}前不分成，${PARTNER_LABEL}分成为 0；${formatCnDate(EXPENSE_START_DATE)}起${PARTNER_LABEL}垫付的报销照退给她`;
export const EXPENSE_START_TOO_EARLY = `报销从 ${formatCnDate(EXPENSE_START_DATE, true)}起记，不能录入更早的日期`;

export function countsAsExpense(date: string): boolean {
  return date >= EXPENSE_START_DATE;
}

export function countsInProfitShare(date: string): boolean {
  return date >= PROFIT_SHARE_START_DATE;
}

/** 该结算段是否已进入分成窗口（段结束日达到起算日即开放，方便以后改起算日） */
export function decadeSharesOpen(decade: Pick<Decade, "to">): boolean {
  return decade.to >= PROFIT_SHARE_START_DATE;
}

/**
 * 段内展示用的分成比例。
 * 整段早于起算日：章鱼哥 100%、周诗懿 0；整段不早于起算日：60% / 40%；
 * 跨起算日（例如 2026-11-16 至月末含 11-21）：比例记 -1，金额仍按日期逐笔计算。
 */
export function decadeShareRates(decade: Pick<Decade, "from" | "to">): { owner: number; partner: number } {
  if (decade.to < PROFIT_SHARE_START_DATE) return { owner: 1, partner: 0 };
  if (decade.from >= PROFIT_SHARE_START_DATE) return { owner: OWNER_SHARE, partner: PARTNER_SHARE };
  return { owner: -1, partner: -1 };
}

/** 合账卡片上的分账标题 */
export function decadeSplitTitle(row: Pick<DecadeSettlement, "sharesOpen"> & { owner: Pick<PayerShare, "share"> }): string {
  if (row.owner.share < 0) return `分账 · ${formatCnDate(PROFIT_SHARE_START_DATE)}前后分开计算`;
  return row.sharesOpen ? "六四分账" : `分账 · ${formatCnDate(PROFIT_SHARE_START_DATE)}前不分成`;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  hint?: string;
  preset?: boolean;
  createdAt: string;
  archivedAt?: string | null;
}

export interface ExpenseInput {
  date: string;
  amount: number;
  categoryId: string;
  categoryName: string;
  paidBy: string;
  hasInvoice: boolean;
  note: string;
  status: ExpenseStatus;
  /** 凭证（EXPENSE_RECEIPTS_ENABLED 开后才有；旧记录没有这个字段） */
  receipts?: ExpenseReceipt[];
}

export interface Expense extends ExpenseInput {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  lastMutation?: string;
  createdBy?: string;
  updatedBy?: string;
  deletedBy?: string;
  confirmedBy?: string;
  confirmedAt?: string;
  /** 续费提醒（EXPENSE_RENEW_ENABLED 开后点「续费提醒」才写；有了就不再建） */
  renew?: ExpenseRenew;
}

export interface ExpenseSettings {
  partnerUid: string;
  partnerName: string;
  categories: ExpenseCategory[];
}

export interface Decade {
  month: string;
  /** 生效前 0/1/2 = 三个十天段；2027-01 起 0 = 上半月，1 = 下半月 */
  index: 0 | 1 | 2;
  from: string;
  to: string;
  label: string;
  shortLabel: string;
}

export type DecadePhase = "closed" | "current" | "upcoming";

export interface PayerShare {
  uid: string;
  name: string;
  /** 本段分成比例：分成起算前章鱼哥 1、周诗懿 0；之后 0.6 / 0.4；起算前后混合时为 -1（只看金额） */
  share: number;
  amount: number;
  advance: number;
}

export interface DecadeSettlement {
  decade: Decade;
  phase: DecadePhase;
  /** 是否已到分成起算日；未到时利润全归章鱼哥、周诗懿为 0；之后按六四分（只纳入起算日及之后的账） */
  sharesOpen: boolean;
  revenue: number;
  cost: number;
  expense: number;
  totalCost: number;
  salesProfit: number;
  profit: number;
  owner: PayerShare;
  partner: PayerShare;
  partnerReceive: number;
}

export interface MonthSettlement {
  month: string;
  decades: DecadeSettlement[];
  /** 已出账 + 进行中的段合计；未出账段不计入 */
  posted: DecadeSettlement;
  pendingCount: number;
}

export interface MonthCompare {
  month: string;
  salesProfit: number;
  profit: number;
  /** 进行中的月份只计到已出账/进行中的段 */
  partial: boolean;
}

export interface ExpenseMeta {
  owner: { uid: string; name: string };
  partner: { uid: string; name: string };
  categories: ExpenseCategory[];
  salesPayerEnabled: boolean;
  /** 凭证上传是否已开放（EXPENSE_RECEIPTS_ENABLED） */
  receiptsEnabled?: boolean;
}

const SETTINGS_KEYS = new Set(["id", "_categories", "_settings"]);
export const isExpenseRecord = (row: { id?: string } | null | undefined) =>
  !!row && typeof row.id === "string" && !SETTINGS_KEYS.has(row.id) && !row.id.startsWith("_");

export function monthEnd(month: string): string {
  const from = `${month}-01`;
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return addDays(d.toISOString().slice(0, 10), -1);
}

export function monthDays(month: string): number {
  return Number(monthEnd(month).slice(8));
}

export function decadesOf(month: string): Decade[] {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("月份无效");
  const end = monthEnd(month);
  const last = Number(end.slice(8));
  const m = Number(month.slice(5, 7));
  const range = (index: 0 | 1 | 2, start: number, stop: number, label: string, shortLabel: string): Decade => {
    const from = `${month}-${String(start).padStart(2, "0")}`;
    const to = `${month}-${String(stop).padStart(2, "0")}`;
    return { month, index, from, to, label, shortLabel };
  };
  if (usesHalfMonth(month)) {
    return [
      range(0, 1, 15, `${m}月 1–15 日`, "1–15 日"),
      range(1, 16, last, `${m}月 16–${last} 日`, "16–月末"),
    ];
  }
  return [
    range(0, 1, Math.min(10, last), `${m}月 1–10 日`, "1–10 日"),
    range(1, 11, Math.min(20, last), `${m}月 11–20 日`, "11–20 日"),
    range(2, 21, last, `${m}月 21–${last} 日`, "21–月末"),
  ];
}

export function decadeOf(date: string): Decade {
  if (!validDate(date)) throw new Error("日期无效");
  const month = date.slice(0, 7);
  const day = Number(date.slice(8));
  const list = decadesOf(month);
  if (usesHalfMonth(month)) return list[day <= 15 ? 0 : 1];
  return list[day <= 10 ? 0 : day <= 20 ? 1 : 2];
}

export function decadePhase(decade: Decade, today: string): DecadePhase {
  if (today < decade.from) return "upcoming";
  if (today > decade.to) return "closed";
  return "current";
}

/** 当前段 + 后面两段（可跨月） */
export function upcomingDecades(today: string, count = 3): Decade[] {
  if (!validDate(today)) throw new Error("日期无效");
  const out: Decade[] = [];
  let month = today.slice(0, 7);
  let list = decadesOf(month);
  let i = list.findIndex((d) => today >= d.from && today <= d.to);
  if (i < 0) i = 0;
  while (out.length < count) {
    if (i >= list.length) {
      const [y, m] = month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m, 1)); // month is 1-based here after +1 via Date.UTC(y, m, 1)
      month = next.toISOString().slice(0, 7);
      list = decadesOf(month);
      i = 0;
    }
    out.push(list[i]);
    i += 1;
  }
  return out;
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function isBookedStatus(status: ExpenseStatus): boolean {
  return BOOKED_STATUSES.includes(status);
}

/** 进货付款人：开关开且有 paidBy 才用 paidBy，否则按录入人；旧数据没有录入人视为管理员 */
export function salePayer(
  sale: Pick<Sale, "createdBy" | "paidBy">,
  ownerUid: string,
  payerEnabled: boolean,
): string {
  if (payerEnabled && sale.paidBy) return sale.paidBy;
  return sale.createdBy || ownerUid;
}

export function splitProfit(profit: number): { owner: number; partner: number } {
  const owner = Math.round(profit * OWNER_SHARE);
  return { owner, partner: profit - owner };
}

export interface People {
  ownerUid: string;
  ownerName?: string;
  partnerUid: string;
  partnerName?: string;
}

function payerShare(
  uid: string,
  name: string,
  share: number,
  profitPart: number,
  advance: number,
): PayerShare {
  return { uid, name, share, amount: profitPart, advance };
}

const emptyPosted = (month: string, people: People): DecadeSettlement => {
  const decade: Decade = {
    month,
    index: 0,
    from: `${month}-01`,
    to: `${month}-01`,
    label: "",
    shortLabel: "已出账合计",
  };
  const zero = splitProfit(0);
  return {
    decade,
    phase: "closed",
    sharesOpen: false,
    revenue: 0,
    cost: 0,
    expense: 0,
    totalCost: 0,
    salesProfit: 0,
    profit: 0,
    owner: payerShare(people.ownerUid, people.ownerName || OWNER_LABEL, OWNER_SHARE, zero.owner, 0),
    partner: payerShare(people.partnerUid, people.partnerName || PARTNER_LABEL, PARTNER_SHARE, zero.partner, 0),
    partnerReceive: 0,
  };
};

export function settleDecade(
  decade: Decade,
  today: string,
  sales: Sale[],
  expenses: Expense[],
  people: People,
  payerEnabled: boolean,
): DecadeSettlement {
  const phase = decadePhase(decade, today);
  const sharesOpen = decadeSharesOpen(decade);
  const rates = decadeShareRates(decade);
  const ownerName = people.ownerName || OWNER_LABEL;
  const partnerName = people.partnerName || PARTNER_LABEL;
  if (phase === "upcoming") {
    const zero = splitProfit(0);
    return {
      decade,
      phase,
      sharesOpen,
      revenue: 0,
      cost: 0,
      expense: 0,
      totalCost: 0,
      salesProfit: 0,
      profit: 0,
      owner: payerShare(people.ownerUid, ownerName, rates.owner, zero.owner, 0),
      partner: payerShare(people.partnerUid, partnerName, rates.partner, zero.partner, 0),
      partnerReceive: 0,
    };
  }
  const inRange = (date: string) => date >= decade.from && date <= decade.to;
  const activeSales = sales.filter((s) => !s.deletedAt && inRange(s.date));
  const booked = expenses.filter(
    (e) => !e.deletedAt && inRange(e.date) && isBookedStatus(e.status) && countsAsExpense(e.date),
  );
  // 合账展示本段全部销售收入、进货和已起算的报销，实际利润照常计算；
  // 分成起算日之前的利润全归章鱼哥（周诗懿为 0），起算日及之后的按六四分；
  // 垫付：进货从分成起算日算起，报销从报销起算日算起（起算前周诗懿垫付的报销也退给她）
  const revenue = activeSales.reduce((n, s) => n + s.revenue, 0);
  const cost = activeSales.reduce((n, s) => n + s.cost, 0);
  const expense = booked.reduce((n, e) => n + e.amount, 0);
  const totalCost = cost + expense;
  const salesProfit = revenue - cost;
  const profit = revenue - totalCost;
  const shareSales = activeSales.filter((s) => countsInProfitShare(s.date));
  const shareExpenses = booked.filter((e) => countsInProfitShare(e.date));
  const shareProfit =
    shareSales.reduce((n, s) => n + s.revenue - s.cost, 0) - shareExpenses.reduce((n, e) => n + e.amount, 0);
  const parts = splitProfit(shareProfit);
  const advances: Record<string, number> = {};
  const add = (uid: string, n: number) => {
    advances[uid] = (advances[uid] || 0) + n;
  };
  for (const s of shareSales) add(salePayer(s, people.ownerUid, payerEnabled), s.cost);
  for (const e of shareExpenses) add(e.paidBy || people.ownerUid, e.amount);
  // 报销起算日到分成起算日之间：利润虽全归章鱼哥，但周诗懿垫付的已确认报销照样退给她（报销照常从利润里扣）；
  // 章鱼哥自己垫付的不用退给自己
  for (const e of booked) {
    if (!countsInProfitShare(e.date) && e.paidBy && e.paidBy === people.partnerUid && e.paidBy !== people.ownerUid)
      add(e.paidBy, e.amount);
  }
  const ownerAdvance = advances[people.ownerUid] || 0;
  const partnerAdvance = advances[people.partnerUid] || 0;
  return {
    decade,
    phase,
    sharesOpen,
    revenue,
    cost,
    expense,
    totalCost,
    salesProfit,
    profit,
    owner: payerShare(
      people.ownerUid,
      ownerName,
      rates.owner,
      profit - shareProfit + parts.owner,
      ownerAdvance,
    ),
    partner: payerShare(people.partnerUid, partnerName, rates.partner, parts.partner, partnerAdvance),
    partnerReceive: partnerAdvance + parts.partner,
  };
}

export function settleMonth(
  month: string,
  today: string,
  sales: Sale[],
  expenses: Expense[],
  people: People,
  payerEnabled: boolean,
): MonthSettlement {
  const decades = decadesOf(month).map((d) =>
    settleDecade(d, today, sales, expenses, people, payerEnabled),
  );
  const posted = emptyPosted(month, people);
  const counted = decades.filter((row) => row.phase !== "upcoming");
  // 已出账合计：全部为分成起算前 → 章鱼哥 100%、周诗懿 0；全部已分成 → 六四；混合时比例按金额显示
  if (counted.length && counted.every((row) => row.sharesOpen)) {
    posted.owner.share = OWNER_SHARE;
    posted.partner.share = PARTNER_SHARE;
  } else if (counted.every((row) => !row.sharesOpen)) {
    posted.owner.share = 1;
    posted.partner.share = 0;
  } else {
    posted.owner.share = -1;
    posted.partner.share = -1;
  }
  for (const row of counted) {
    if (row.sharesOpen) posted.sharesOpen = true;
    posted.revenue += row.revenue;
    posted.cost += row.cost;
    posted.expense += row.expense;
    posted.totalCost += row.totalCost;
    posted.salesProfit += row.salesProfit;
    posted.profit += row.profit;
    posted.owner.advance += row.owner.advance;
    posted.partner.advance += row.partner.advance;
    posted.owner.amount += row.owner.amount;
    posted.partner.amount += row.partner.amount;
    posted.partnerReceive += row.partnerReceive;
  }
  const pendingCount = expenses.filter(
    (e) =>
      !e.deletedAt &&
      e.date.startsWith(month) &&
      e.status === "pending_confirm" &&
      countsAsExpense(e.date),
  ).length;
  return { month, decades, posted, pendingCount };
}

export function compareMonths(
  today: string,
  sales: Sale[],
  expenses: Expense[],
  people: People,
  payerEnabled: boolean,
  count = 5,
): MonthCompare[] {
  const current = today.slice(0, 7);
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(current, i - count + 1);
    const settled = settleMonth(month, today, sales, expenses, people, payerEnabled);
    const partial = month === current && settled.decades.some((d) => d.phase === "upcoming");
    return {
      month,
      salesProfit: settled.posted.salesProfit,
      profit: settled.posted.profit,
      partial,
    };
  });
}

const NAME_MAX = 40;
const NOTE_MAX = 2000;

export function validateExpense(raw: ExpenseInput, categories: ExpenseCategory[]): ExpenseInput {
  if (!raw || typeof raw !== "object") throw new Error("记录格式无效");
  if (!validDate(raw.date)) throw new Error("请选择有效日期");
  if (raw.date < EXPENSE_START_DATE) throw new Error(EXPENSE_START_TOO_EARLY);
  if (!Number.isSafeInteger(raw.amount) || raw.amount <= 0 || raw.amount > 999_999_999_99)
    throw new Error("请填写有效金额");
  if (typeof raw.categoryId !== "string" || raw.categoryId.length > 200)
    throw new Error("请选择分类");
  const cat = categories.find((c) => c.id === raw.categoryId && !c.archivedAt);
  if (!cat) throw new Error("请选择分类");
  if (typeof raw.paidBy !== "string" || !raw.paidBy || raw.paidBy.length > 128 || !/^[\w-]+$/.test(raw.paidBy))
    throw new Error("请选择谁出的钱");
  const receipts = validateReceipts(raw.receipts);
  if (typeof raw.hasInvoice !== "boolean" && !receipts.length) throw new Error("请选择有无发票");
  if (typeof raw.note !== "string" || raw.note.length > NOTE_MAX) throw new Error("备注过长");
  if (
    raw.status !== "pending_confirm" &&
    raw.status !== "rejected" &&
    raw.status !== "pending_reimburse" &&
    raw.status !== "reimbursed"
  )
    throw new Error("状态无效");
  return {
    date: raw.date,
    amount: raw.amount,
    categoryId: cat.id,
    categoryName: cat.name,
    paidBy: raw.paidBy,
    hasInvoice: deriveHasInvoice(receipts, raw.hasInvoice === true),
    note: raw.note,
    status: raw.status,
    ...(receipts.length ? { receipts } : {}),
  };
}

export function validateCategoryName(name: unknown): string {
  if (typeof name !== "string") throw new Error("请填写分类名称");
  const n = name.trim();
  if (!n) throw new Error("请填写分类名称");
  if (n.length > NAME_MAX) throw new Error("分类名称最多 40 字");
  return n;
}

export function defaultSettings(now: string, partnerUid = "", partnerName = PARTNER_LABEL): ExpenseSettings {
  return {
    partnerUid,
    partnerName: partnerName || PARTNER_LABEL,
    categories: DEFAULT_CATEGORIES.map((c) => ({
      ...c,
      preset: true,
      createdAt: now,
    })),
  };
}

export function displayPayer(uid: string, people: People): string {
  if (uid === people.ownerUid) return people.ownerName || OWNER_LABEL;
  if (uid === people.partnerUid) return people.partnerName || PARTNER_LABEL;
  return PARTNER_LABEL;
}

/* ───────── 阶段工资卡 ─────────
 * 2026-12 及以前按十天段，2027-01 起按半月。公式不变，只换分段。
 * 当前阶段应得工资 = 本段利润按四六分成（分成起算前全归章鱼哥）+ 本段该人经管理员审批通过的报销
 *   （审批通过 = 待报销 / 已报销；待确认、已驳回不算）
 * 每人结余 = 本段该人名下销售的收款合计 − 这些销售的进货成本合计（按销售归属算人，见 saleOwner）
 * 本阶段需补发款 = 应得工资 − 结余（负数 = 此人手里钱多，需退回）
 * 本月 / 本年度累计工资 = 本月 / 本年各阶段应得工资之和（未到的段为 0；年度从系统有数据的首月起）
 */
export interface PersonWage {
  uid: string;
  name: string;
  /** 本段分成比例：起算前章鱼哥 1、周诗懿 0；之后 0.6 / 0.4；跨起算日为 -1 */
  share: number;
  /** 本段利润分成部分 */
  profitPart: number;
  /** 本段本人已审批报销 */
  approvedExpense: number;
  /** 当前阶段应得工资 */
  wage: number;
  /** 本段本人名下收款 */
  received: number;
  /** 本段本人名下进货成本 */
  cost: number;
  /** 结余 = received − cost */
  balance: number;
  /** 需补发款 = wage − balance（负数需退回） */
  due: number;
  /** 本月累计工资 */
  month: number;
  /** 本年度累计工资 */
  year: number;
}

export interface WageBoard {
  today: string;
  decade: Decade;
  /** 本段实际利润（扣进货和已审批报销） */
  decadeProfit: number;
  /** 本月利润总额：本月已出账 + 进行中各段实际利润之和 */
  monthProfit: number;
  /** 年度累计起算月（系统有数据的首月；本年无数据时为 1 月） */
  yearFrom: string;
  owner: PersonWage;
  partner: PersonWage;
}

/**
 * 销售归属人：记账时选的「谁的」（paidBy）优先，没有就看录入人；
 * 是周诗懿的算周诗懿，其余（含旧数据没有这两个字段的）算章鱼哥
 */
export function saleOwner(sale: Pick<Sale, "createdBy" | "paidBy">, people: People): string {
  const who = sale.paidBy || sale.createdBy;
  return who && who === people.partnerUid && who !== people.ownerUid ? people.partnerUid : people.ownerUid;
}

/** 某个结算段两人的应得工资（分成 + 本人已审批报销） */
export function decadeWages(
  row: DecadeSettlement,
  expenses: Expense[],
  people: People,
): { owner: number; partner: number; ownerExpense: number; partnerExpense: number } {
  if (row.phase === "upcoming") return { owner: 0, partner: 0, ownerExpense: 0, partnerExpense: 0 };
  const { from, to } = row.decade;
  let ownerExpense = 0;
  let partnerExpense = 0;
  for (const e of expenses) {
    if (e.deletedAt || e.date < from || e.date > to || !isBookedStatus(e.status) || !countsAsExpense(e.date)) continue;
    if (e.paidBy && e.paidBy === people.partnerUid && e.paidBy !== people.ownerUid) partnerExpense += e.amount;
    else ownerExpense += e.amount;
  }
  return {
    owner: row.owner.amount + ownerExpense,
    partner: row.partner.amount + partnerExpense,
    ownerExpense,
    partnerExpense,
  };
}

export function wageBoard(
  today: string,
  sales: Sale[],
  expenses: Expense[],
  people: People,
  payerEnabled: boolean,
): WageBoard {
  if (!validDate(today)) throw new Error("日期无效");
  const active = sales.filter((s) => !s.deletedAt);
  const cur = decadeOf(today);
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const monthWages = (m: string) => {
    const settled = settleMonth(m, today, active, expenses, people, payerEnabled);
    let owner = 0;
    let partner = 0;
    for (const row of settled.decades) {
      const w = decadeWages(row, expenses, people);
      owner += w.owner;
      partner += w.partner;
    }
    return { settled, owner, partner };
  };
  const thisMonth = monthWages(month);
  const row = thisMonth.settled.decades[cur.index];
  const w = decadeWages(row, expenses, people);
  // 年度：从本年有数据的首月起，逐月累加到本月
  const dated = [
    ...active.map((s) => s.date),
    ...expenses.filter((e) => !e.deletedAt && isBookedStatus(e.status) && countsAsExpense(e.date)).map((e) => e.date),
  ].filter((d) => d.startsWith(year) && d <= today);
  const first = dated.length ? dated.reduce((a, b) => (a < b ? a : b)).slice(0, 7) : month;
  let yearOwner = 0;
  let yearPartner = 0;
  for (let m = first; m <= month; m = shiftMonth(m, 1)) {
    const r = m === month ? thisMonth : monthWages(m);
    yearOwner += r.owner;
    yearPartner += r.partner;
  }
  const inDecade = active.filter((s) => s.date >= cur.from && s.date <= cur.to);
  const sum = (uid: string, key: "revenue" | "cost") =>
    inDecade.filter((s) => saleOwner(s, people) === uid).reduce((n, s) => n + s[key], 0);
  const person = (
    uid: string,
    name: string,
    share: number,
    profitPart: number,
    approvedExpense: number,
    wage: number,
    monthTotal: number,
    yearTotal: number,
  ): PersonWage => {
    const received = sum(uid, "revenue");
    const cost = sum(uid, "cost");
    const balance = received - cost;
    return { uid, name, share, profitPart, approvedExpense, wage, received, cost, balance, due: wage - balance, month: monthTotal, year: yearTotal };
  };
  return {
    today,
    decade: cur,
    decadeProfit: row.profit,
    monthProfit: thisMonth.settled.posted.profit,
    yearFrom: first,
    owner: person(people.ownerUid, row.owner.name, row.owner.share, row.owner.amount, w.ownerExpense, w.owner, thisMonth.owner, yearOwner),
    partner: person(people.partnerUid, row.partner.name, row.partner.share, row.partner.amount, w.partnerExpense, w.partner, thisMonth.partner, yearPartner),
  };
}
