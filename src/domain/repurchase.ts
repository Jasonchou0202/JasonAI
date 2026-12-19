import { isAcceptanceCustomer, isAcceptanceProduct } from "./catalog";
import {
  customerRoots,
  displayCustomerName,
} from "./customers";
import { filterSales } from "./finance";
import type { Customer, Sale } from "./model";

/** 复购：同一归并客户有效成交 ≥ 2 单 */
export const REPURCHASE_MIN_ORDERS = 2;
/** 跨月复购：有效成交覆盖 ≥ 2 个自然月 */
export const CROSS_MONTH_MIN = 2;
/** 高毛利筛选：累计毛利 ≥ ¥1,000（分） */
export const HIGH_PROFIT_CENTS = 1_000_00;

export type RepurchaseTierId = "vip" | "high" | "potential" | "stable" | "entry";
export type RepurchaseFilter = "all" | "crossMonth" | "highProfit" | "activeMonth";
export type RepurchaseSort = "profit" | "revenue" | "orders" | "months" | "recent";

export const REPURCHASE_TIERS: {
  id: RepurchaseTierId;
  label: string;
  min: number;
}[] = [
  { id: "vip", label: "≥¥5,000（核心大客）", min: 5_000_00 },
  { id: "high", label: "¥2,000–4,999（高价值）", min: 2_000_00 },
  { id: "potential", label: "¥1,000–1,999（潜力升级）", min: 1_000_00 },
  { id: "stable", label: "¥500–999（稳定复购）", min: 500_00 },
  { id: "entry", label: "<¥500（入门复购）", min: Number.NEGATIVE_INFINITY },
];

export const REPURCHASE_SORTS: { id: RepurchaseSort; label: string }[] = [
  { id: "profit", label: "累计毛利" },
  { id: "revenue", label: "累计营收" },
  { id: "orders", label: "订单数" },
  { id: "months", label: "复购月数" },
  { id: "recent", label: "最近下单" },
];

export const REPURCHASE_FILTERS: { id: RepurchaseFilter; label: string }[] = [
  { id: "all", label: "全部复购" },
  { id: "crossMonth", label: "跨月复购（≥2月）" },
  { id: "highProfit", label: "高毛利（≥¥1,000）" },
  { id: "activeMonth", label: "本月活跃" },
];

export interface RepurchaseProduct {
  name: string;
  count: number;
}

export interface RepurchaseCustomer {
  rank: number;
  customerId: string | null;
  name: string;
  aliases: string[];
  orderCount: number;
  monthCount: number;
  firstMonth: string;
  lastMonth: string;
  lastDate: string;
  revenue: number;
  cost: number;
  profit: number;
  products: RepurchaseProduct[];
  crossMonth: boolean;
  highProfit: boolean;
  activeThisMonth: boolean;
}

export interface RepurchaseOverview {
  payingCustomers: number;
  repurchaseCustomers: number;
  repurchaseCustomerShare: number;
  crossMonthCustomers: number;
  crossMonthShare: number;
  repurchaseProfit: number;
  totalProfit: number;
  repurchaseProfitShare: number;
  repurchaseRevenue: number;
  totalRevenue: number;
  repurchaseRevenueShare: number;
  repurchaseOrders: number;
}

export interface RepurchaseTierRow {
  id: RepurchaseTierId;
  label: string;
  count: number;
  profit: number;
  share: number;
}

export interface RepurchaseAnalysis {
  overview: RepurchaseOverview;
  customers: RepurchaseCustomer[];
  topProfit: RepurchaseCustomer[];
  tiers: RepurchaseTierRow[];
  insight: string;
  currentMonth: string;
}

export interface RepurchaseTableSummary {
  customers: number;
  orders: number;
  revenue: number;
  profit: number;
}

function validIpv4(ip: string): boolean {
  return ip.split(".").every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

/**
 * 统计/展示用客户名：去掉前缀 ✅（及紧随空格），再去掉末尾 IPv4
 *（允许空格、下划线、短横线或直接粘在名字后）。不改原订单。
 */
export function repurchaseDisplayName(name: string): string {
  const trimmed = name.trim();
  const withoutCheck = trimmed.replace(/^✅+\s*/u, "").replace(/✅/g, "").trim();
  const source = withoutCheck || trimmed;
  // 先在仍带分隔符的原文上剥 IP，避免 displayCustomerName 先去掉 IP 却留下 _ / -
  const match = /(?:[\s_\-]+)?((?:\d{1,3}\.){3}\d{1,3})$/.exec(source);
  if (match && validIpv4(match[1])) {
    const cut = source.slice(0, match.index).replace(/[\s_\-]+$/u, "").trim();
    if (cut) return cut;
    return source;
  }
  return displayCustomerName(source) || trimmed;
}

export function repurchaseNameKey(name: string): string {
  return repurchaseDisplayName(name);
}

/** 有效成交：未删除、非验收测试客户/商品。空客户名仍计入总营收/总毛利。 */
export function repurchaseValidSales(sales: readonly Sale[]): Sale[] {
  return filterSales([...sales]).filter(
    (sale) =>
      !isAcceptanceCustomer(sale.customer) &&
      !isAcceptanceProduct(sale.productName),
  );
}

export function repurchaseTierOf(profitCents: number): RepurchaseTierId {
  return REPURCHASE_TIERS.find((tier) => profitCents >= tier.min)!.id;
}

export function shareOf(part: number, whole: number): number {
  if (!whole) return 0;
  return part / whole;
}

export function formatShare(part: number, whole: number): string {
  if (!whole) return "0%";
  const pct = Math.round((part / whole) * 1000) / 10;
  return `${pct.toFixed(1).replace(/\.0$/, "")}%`;
}

class UnionFind {
  private parent = new Map<string, string>();
  find(id: string): string {
    const current = this.parent.get(id) ?? id;
    if (current === id) {
      this.parent.set(id, id);
      return id;
    }
    const root = this.find(current);
    this.parent.set(id, root);
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function monthOf(date: string): string {
  return date.slice(0, 7);
}

function topProducts(sales: Sale[]): RepurchaseProduct[] {
  const counts = new Map<string, number>();
  for (const sale of sales)
    counts.set(sale.productName, (counts.get(sale.productName) || 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort(
      (a, b) =>
        b.count - a.count || a.name.localeCompare(b.name, "zh-CN"),
    )
    .slice(0, 3);
}

function pickRepresentative(
  names: string[],
  sales: Sale[],
  customers: readonly Customer[],
  roots: Map<string, string>,
  nameKey: string,
): { customerId: string | null; name: string; aliases: string[] } {
  const byName = new Map(customers.map((c) => [c.name, c]));
  const rootIds = new Set<string>();
  for (const name of names) {
    const customer = byName.get(name);
    if (!customer) continue;
    rootIds.add(roots.get(customer.id) || customer.id);
  }
  const rootCustomers = [...rootIds]
    .map((id) => customers.find((c) => c.id === id))
    .filter((c): c is Customer => Boolean(c));
  const ordersByRoot = new Map<string, number>();
  for (const sale of sales) {
    const customer = byName.get(sale.customer);
    if (!customer) continue;
    const root = roots.get(customer.id) || customer.id;
    ordersByRoot.set(root, (ordersByRoot.get(root) || 0) + 1);
  }
  const ranked = [...rootCustomers].sort((a, b) => {
    const aClean = repurchaseDisplayName(a.name) === nameKey ? 0 : 1;
    const bClean = repurchaseDisplayName(b.name) === nameKey ? 0 : 1;
    return (
      aClean - bClean ||
      (ordersByRoot.get(b.id) || 0) - (ordersByRoot.get(a.id) || 0) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id)
    );
  });
  const aliases = [
    ...new Set(
      names
        .map((name) => name.trim())
        .filter((name) => name && repurchaseDisplayName(name) !== nameKey),
    ),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));
  return {
    customerId: ranked[0]?.id ?? null,
    name: nameKey,
    aliases,
  };
}

function insightText(
  customers: RepurchaseCustomer[],
  repurchaseProfit: number,
): string {
  if (!customers.length)
    return "当前还没有复购客户。同一客户完成第 2 单后，会出现在这里。";
  const high = customers.filter((row) => row.profit >= HIGH_PROFIT_CENTS);
  if (!high.length)
    return `当前 ${customers.length} 位复购客户里，还没有累计毛利达到 ¥1,000 的高毛利客户。`;
  if (repurchaseProfit <= 0)
    return `前 ${high.length} 位高毛利复购客户（累计毛利 ≥¥1,000）是后续跟进的首要名单。`;
  const highProfit = high.reduce((sum, row) => sum + row.profit, 0);
  return `前 ${high.length} 位高毛利复购客户（累计毛利 ≥¥1,000）贡献了 ${formatShare(highProfit, repurchaseProfit)} 的复购毛利，是后续跟进与升级服务的首要名单。`;
}

export function buildRepurchaseAnalysis(
  sales: readonly Sale[],
  customers: readonly Customer[],
  today: string,
): RepurchaseAnalysis {
  const currentMonth = today.slice(0, 7);
  const valid = repurchaseValidSales(sales);
  const named = valid.filter((sale) => sale.customer.trim());
  const roots = customers.length ? customerRoots(customers) : new Map<string, string>();
  const byName = new Map(customers.map((c) => [c.name, c]));
  const uf = new UnionFind();
  const names = [...new Set(named.map((sale) => sale.customer))];
  for (const name of names) uf.find("n:" + name);

  const byRoot = new Map<string, string>();
  const byKey = new Map<string, string>();
  for (const name of names) {
    const node = "n:" + name;
    const key = repurchaseNameKey(name);
    if (key) {
      const prev = byKey.get(key);
      if (prev) uf.union(prev, node);
      else byKey.set(key, node);
    }
    const customer = byName.get(name);
    if (!customer) continue;
    const root = roots.get(customer.id);
    if (!root) continue;
    const prev = byRoot.get(root);
    if (prev) uf.union(prev, node);
    else byRoot.set(root, node);
  }

  const groups = new Map<string, Sale[]>();
  for (const sale of named) {
    const root = uf.find("n:" + sale.customer);
    const list = groups.get(root) || [];
    list.push(sale);
    groups.set(root, list);
  }

  const payingCustomers = groups.size;
  const totalRevenue = valid.reduce((sum, sale) => sum + sale.revenue, 0);
  const totalProfit = valid.reduce(
    (sum, sale) => sum + sale.revenue - sale.cost,
    0,
  );

  const repurchaseRows: RepurchaseCustomer[] = [];
  for (const groupSales of groups.values()) {
    if (groupSales.length < REPURCHASE_MIN_ORDERS) continue;
    const groupNames = [...new Set(groupSales.map((sale) => sale.customer))];
    const nameKey =
      groupNames
        .map(repurchaseNameKey)
        .sort((a, b) => a.length - b.length || a.localeCompare(b, "zh-CN"))[0] ||
      repurchaseNameKey(groupNames[0]);
    const months = [...new Set(groupSales.map((sale) => monthOf(sale.date)))].sort();
    const lastDate = groupSales
      .map((sale) => sale.date)
      .sort()
      .at(-1)!;
    const revenue = groupSales.reduce((sum, sale) => sum + sale.revenue, 0);
    const cost = groupSales.reduce((sum, sale) => sum + sale.cost, 0);
    const profit = revenue - cost;
    const picked = pickRepresentative(
      groupNames,
      groupSales,
      customers,
      roots,
      nameKey,
    );
    repurchaseRows.push({
      rank: 0,
      customerId: picked.customerId,
      name: picked.name,
      aliases: picked.aliases,
      orderCount: groupSales.length,
      monthCount: months.length,
      firstMonth: months[0],
      lastMonth: months[months.length - 1],
      lastDate,
      revenue,
      cost,
      profit,
      products: topProducts(groupSales),
      crossMonth: months.length >= CROSS_MONTH_MIN,
      highProfit: profit >= HIGH_PROFIT_CENTS,
      activeThisMonth: groupSales.some(
        (sale) => monthOf(sale.date) === currentMonth,
      ),
    });
  }

  const ranked = sortRepurchaseCustomers(repurchaseRows, "profit");
  ranked.forEach((row, index) => {
    row.rank = index + 1;
  });

  const repurchaseProfit = ranked.reduce((sum, row) => sum + row.profit, 0);
  const repurchaseRevenue = ranked.reduce((sum, row) => sum + row.revenue, 0);
  const repurchaseOrders = ranked.reduce((sum, row) => sum + row.orderCount, 0);
  const crossMonthCustomers = ranked.filter((row) => row.crossMonth).length;

  const overview: RepurchaseOverview = {
    payingCustomers,
    repurchaseCustomers: ranked.length,
    repurchaseCustomerShare: shareOf(ranked.length, payingCustomers),
    crossMonthCustomers,
    crossMonthShare: shareOf(crossMonthCustomers, payingCustomers),
    repurchaseProfit,
    totalProfit,
    repurchaseProfitShare: shareOf(repurchaseProfit, totalProfit),
    repurchaseRevenue,
    totalRevenue,
    repurchaseRevenueShare: shareOf(repurchaseRevenue, totalRevenue),
    repurchaseOrders,
  };

  const tiers: RepurchaseTierRow[] = REPURCHASE_TIERS.map((tier) => {
    const rows = ranked.filter((row) => repurchaseTierOf(row.profit) === tier.id);
    const profit = rows.reduce((sum, row) => sum + row.profit, 0);
    return {
      id: tier.id,
      label: tier.label,
      count: rows.length,
      profit,
      share: shareOf(profit, repurchaseProfit),
    };
  });

  return {
    overview,
    customers: ranked,
    topProfit: ranked.slice(0, 10),
    tiers,
    insight: insightText(ranked, repurchaseProfit),
    currentMonth,
  };
}

export function matchesRepurchaseFilter(
  row: RepurchaseCustomer,
  filter: RepurchaseFilter,
): boolean {
  if (filter === "crossMonth") return row.crossMonth;
  if (filter === "highProfit") return row.highProfit;
  if (filter === "activeMonth") return row.activeThisMonth;
  return true;
}

export function matchesRepurchaseSearch(
  row: RepurchaseCustomer,
  query: string,
): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return [row.name, ...row.aliases, ...row.products.map((p) => p.name)]
    .join(" ")
    .toLocaleLowerCase()
    .includes(q);
}

export function filterRepurchaseCustomers(
  rows: readonly RepurchaseCustomer[],
  filter: RepurchaseFilter,
  query = "",
): RepurchaseCustomer[] {
  return rows.filter(
    (row) =>
      matchesRepurchaseFilter(row, filter) && matchesRepurchaseSearch(row, query),
  );
}

export function repurchaseFilterCounts(
  rows: readonly RepurchaseCustomer[],
): Record<RepurchaseFilter, number> {
  return {
    all: rows.length,
    crossMonth: rows.filter((row) => row.crossMonth).length,
    highProfit: rows.filter((row) => row.highProfit).length,
    activeMonth: rows.filter((row) => row.activeThisMonth).length,
  };
}

export function sortRepurchaseCustomers(
  rows: readonly RepurchaseCustomer[],
  sort: RepurchaseSort,
): RepurchaseCustomer[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    const primary =
      sort === "revenue"
        ? b.revenue - a.revenue
        : sort === "orders"
          ? b.orderCount - a.orderCount
          : sort === "months"
            ? b.monthCount - a.monthCount
            : sort === "recent"
              ? b.lastDate.localeCompare(a.lastDate)
              : b.profit - a.profit;
    return (
      primary ||
      b.profit - a.profit ||
      b.orderCount - a.orderCount ||
      a.name.localeCompare(b.name, "zh-CN")
    );
  });
  return copy;
}

export function summarizeRepurchaseRows(
  rows: readonly RepurchaseCustomer[],
): RepurchaseTableSummary {
  return {
    customers: rows.length,
    orders: rows.reduce((sum, row) => sum + row.orderCount, 0),
    revenue: rows.reduce((sum, row) => sum + row.revenue, 0),
    profit: rows.reduce((sum, row) => sum + row.profit, 0),
  };
}

export function formatProductList(products: readonly RepurchaseProduct[]): string {
  if (!products.length) return "—";
  return products
    .map((product) =>
      product.count > 1 ? `${product.name}×${product.count}` : product.name,
    )
    .join("、");
}
