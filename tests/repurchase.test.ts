import { describe, expect, it } from "vitest";
import type { Customer, Sale } from "../src/domain/model";
import {
  buildRepurchaseAnalysis,
  filterRepurchaseCustomers,
  formatProductList,
  formatShare,
  matchesRepurchaseSearch,
  repurchaseDisplayName,
  repurchaseFilterCounts,
  repurchaseNameKey,
  repurchaseTierOf,
  repurchaseValidSales,
  sortRepurchaseCustomers,
  summarizeRepurchaseRows,
} from "../src/domain/repurchase";

const sale = (
  id: string,
  customer: string,
  date: string,
  revenue: number,
  cost: number,
  productName = "商品A",
  deletedAt: string | null = null,
): Sale => ({
  id,
  customer,
  productName,
  productId: "p",
  date,
  revenue,
  cost,
  note: "",
  createdAt: date + "T00:00:00.000Z",
  updatedAt: date + "T00:00:00.000Z",
  deletedAt,
  revision: 1,
});

const cust = (
  id: string,
  name: string,
  mergedInto: string | null = null,
): Customer => ({
  id,
  name,
  mergedInto,
  revision: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

describe("客户名 ✅ / IPv4 剥离", () => {
  it("去掉前缀 ✅ 与紧随空格，以及末尾 IP 和常见分隔符", () => {
    expect(repurchaseDisplayName("✅李德嘉")).toBe("李德嘉");
    expect(repurchaseDisplayName("✅ 李德嘉")).toBe("李德嘉");
    expect(repurchaseDisplayName("李德嘉 104.224.161.65")).toBe("李德嘉");
    expect(repurchaseDisplayName("李德嘉_104.224.161.65")).toBe("李德嘉");
    expect(repurchaseDisplayName("李德嘉-104.224.161.65")).toBe("李德嘉");
    expect(repurchaseDisplayName("✅李德嘉_104.224.161.65")).toBe("李德嘉");
    expect(repurchaseNameKey("✅李德嘉 104.224.161.65")).toBe(
      repurchaseNameKey("李德嘉"),
    );
    expect(repurchaseDisplayName("李德嘉2026")).toBe("李德嘉2026");
    expect(repurchaseDisplayName("104.224.161.65")).toBe("104.224.161.65");
  });
});

describe("有效成交过滤", () => {
  it("剔除软删除与验收测试单，保留普通演示客户", () => {
    const rows = repurchaseValidSales([
      sale("1", "小林", "2026-10-01", 10000, 1000),
      sale("2", "小林", "2026-10-02", 10000, 1000, "商品A", "2026-10-03T00:00:00.000Z"),
      sale("3", "虚构导入验收客户1", "2026-10-01", 10000, 1000),
      sale("4", "小林", "2026-10-01", 10000, 1000, "虚构云端验收商品"),
      sale("5", "示例客户 · 小林", "2026-10-01", 10000, 1000),
    ]);
    expect(rows.map((r) => r.id).sort()).toEqual(["1", "5"]);
  });
});

describe("复购聚合", () => {
  const customers = [
    cust("a", "小林"),
    cust("b", "✅小林", "a"),
    cust("c", "阿远"),
    cust("d", "阿远_10.0.0.8"),
    cust("e", "木木"),
    cust("f", "一次客"),
  ];
  const sales = [
    sale("s1", "小林", "2026-08-02", 200_00, 50_00, "年卡"),
    sale("s2", "✅小林", "2026-09-03", 300_00, 80_00, "年卡"),
    sale("s3", "小林", "2026-10-04", 150_00, 40_00, "月卡"),
    sale("s4", "阿远", "2026-10-01", 80_00, 20_00, "月卡"),
    sale("s5", "阿远_10.0.0.8", "2026-10-12", 90_00, 10_00, "月卡"),
    sale("s6", "木木", "2026-07-01", 60_00, 10_00, "体验"),
    sale("s7", "木木", "2026-07-20", 40_00, 10_00, "体验"),
    sale("s8", "一次客", "2026-10-08", 500_00, 10_00, "年卡"),
    sale("s9", "小林", "2026-10-09", 999_00, 1_00, "年卡", "2026-10-10T00:00:00.000Z"),
    sale("s10", "虚构导入验收客户", "2026-10-01", 800_00, 10_00),
    sale("s11", "虚构导入验收客户", "2026-11-01", 800_00, 10_00),
  ];

  it("别名合并与 ✅/IP 归并后识别复购，且不改原订单", () => {
    const snapshot = JSON.stringify(sales);
    const analysis = buildRepurchaseAnalysis(sales, customers, "2026-10-15");
    expect(JSON.stringify(sales)).toBe(snapshot);
    const names = analysis.customers.map((row) => row.name).sort();
    expect(names).toEqual(["小林", "木木", "阿远"]);
    const lin = analysis.customers.find((row) => row.name === "小林")!;
    expect(lin.orderCount).toBe(3);
    expect(lin.monthCount).toBe(3);
    expect(lin.customerId).toBe("a");
    expect(lin.profit).toBe(200_00 - 50_00 + 300_00 - 80_00 + 150_00 - 40_00);
    const yuan = analysis.customers.find((row) => row.name === "阿远")!;
    expect(yuan.orderCount).toBe(2);
    expect(yuan.crossMonth).toBe(false);
    expect(yuan.activeThisMonth).toBe(true);
  });

  it("跨月判定按自然月，本月活跃按传入的当前月", () => {
    const analysis = buildRepurchaseAnalysis(sales, customers, "2026-10-15");
    const lin = analysis.customers.find((row) => row.name === "小林")!;
    const mu = analysis.customers.find((row) => row.name === "木木")!;
    expect(lin.crossMonth).toBe(true);
    expect(lin.firstMonth).toBe("2026-08");
    expect(lin.lastMonth).toBe("2026-10");
    expect(mu.crossMonth).toBe(false);
    expect(mu.activeThisMonth).toBe(false);
    const later = buildRepurchaseAnalysis(sales, customers, "2026-07-31");
    expect(later.customers.find((row) => row.name === "木木")!.activeThisMonth).toBe(
      true,
    );
  });

  it("总览四卡比例按全部成交客户与总营收/总毛利计算", () => {
    const { overview } = buildRepurchaseAnalysis(sales, customers, "2026-10-15");
    expect(overview.payingCustomers).toBe(4);
    expect(overview.repurchaseCustomers).toBe(3);
    expect(overview.crossMonthCustomers).toBe(1);
    expect(overview.repurchaseOrders).toBe(7);
    expect(formatShare(overview.repurchaseCustomers, overview.payingCustomers)).toBe(
      "75%",
    );
    expect(overview.repurchaseProfit).toBe(
      overview.totalProfit - (500_00 - 10_00),
    );
  });

  it("五档分层按累计毛利（分）划分", () => {
    expect(repurchaseTierOf(5_000_00)).toBe("vip");
    expect(repurchaseTierOf(5_000_00 - 1)).toBe("high");
    expect(repurchaseTierOf(2_000_00)).toBe("high");
    expect(repurchaseTierOf(2_000_00 - 1)).toBe("potential");
    expect(repurchaseTierOf(1_000_00)).toBe("potential");
    expect(repurchaseTierOf(1_000_00 - 1)).toBe("stable");
    expect(repurchaseTierOf(500_00)).toBe("stable");
    expect(repurchaseTierOf(500_00 - 1)).toBe("entry");
    const analysis = buildRepurchaseAnalysis(
      [
        sale("v1", "大客", "2026-01-01", 6_000_00, 0),
        sale("v2", "大客", "2026-02-01", 0, 0),
        sale("h1", "高价", "2026-01-01", 2_500_00, 0),
        sale("h2", "高价", "2026-01-02", 0, 0),
        sale("e1", "入门", "2026-01-01", 100_00, 0),
        sale("e2", "入门", "2026-01-02", 50_00, 0),
      ],
      [cust("v", "大客"), cust("h", "高价"), cust("e", "入门")],
      "2026-02-01",
    );
    expect(analysis.tiers.find((t) => t.id === "vip")!.count).toBe(1);
    expect(analysis.tiers.find((t) => t.id === "high")!.count).toBe(1);
    expect(analysis.tiers.find((t) => t.id === "entry")!.count).toBe(1);
    expect(analysis.insight).toContain("高毛利复购客户");
    expect(analysis.insight).not.toMatch(/\d{2,} 位高毛利老客（≥¥1,000）贡献了 74%/);
  });
});

describe("筛选、搜索与排序", () => {
  const customers = [
    cust("a", "小林"),
    cust("b", "阿远"),
    cust("c", "木木"),
  ];
  const sales = [
    sale("1", "小林", "2026-08-01", 3_000_00, 100_00, "年卡"),
    sale("2", "小林", "2026-10-01", 3_000_00, 100_00, "年卡"),
    sale("3", "阿远", "2026-10-02", 200_00, 50_00, "月卡"),
    sale("4", "阿远", "2026-10-03", 200_00, 50_00, "月卡"),
    sale("5", "木木", "2026-09-01", 800_00, 100_00, "体验课"),
    sale("6", "木木", "2026-10-20", 800_00, 100_00, "体验课"),
  ];
  const analysis = buildRepurchaseAnalysis(sales, customers, "2026-10-15");

  it("四项筛选人数实时可算", () => {
    expect(repurchaseFilterCounts(analysis.customers)).toEqual({
      all: 3,
      crossMonth: 2,
      highProfit: 2,
      activeMonth: 3,
    });
    expect(
      filterRepurchaseCustomers(analysis.customers, "crossMonth").map((r) => r.name),
    ).toEqual(["小林", "木木"]);
    expect(
      filterRepurchaseCustomers(analysis.customers, "highProfit").map((r) => r.name),
    ).toEqual(["小林", "木木"]);
  });

  it("可按客户名或常购产品搜索", () => {
    const lin = analysis.customers.find((r) => r.name === "小林")!;
    expect(matchesRepurchaseSearch(lin, "小林")).toBe(true);
    expect(matchesRepurchaseSearch(lin, "年卡")).toBe(true);
    expect(matchesRepurchaseSearch(lin, "月卡")).toBe(false);
    expect(
      filterRepurchaseCustomers(analysis.customers, "all", "体验").map((r) => r.name),
    ).toEqual(["木木"]);
  });

  it("五种排序默认毛利降序，其余维度各自生效", () => {
    expect(sortRepurchaseCustomers(analysis.customers, "profit").map((r) => r.name)).toEqual([
      "小林",
      "木木",
      "阿远",
    ]);
    expect(sortRepurchaseCustomers(analysis.customers, "revenue")[0].name).toBe("小林");
    expect(sortRepurchaseCustomers(analysis.customers, "orders").every((r) => r.orderCount === 2)).toBe(
      true,
    );
    expect(sortRepurchaseCustomers(analysis.customers, "months").map((r) => r.name)).toEqual([
      "小林",
      "木木",
      "阿远",
    ]);
    expect(sortRepurchaseCustomers(analysis.customers, "recent")[0].name).toBe("木木");
  });

  it("表格汇总跟随当前筛选结果", () => {
    const rows = filterRepurchaseCustomers(analysis.customers, "highProfit");
    const summary = summarizeRepurchaseRows(rows);
    expect(summary.customers).toBe(2);
    expect(summary.orders).toBe(4);
    expect(formatProductList(rows[0].products)).toContain("×");
  });
});

describe("空数据边界", () => {
  it("没有销售时全部为零，洞察给出空态文案", () => {
    const analysis = buildRepurchaseAnalysis([], [], "2026-10-15");
    expect(analysis.overview).toMatchObject({
      payingCustomers: 0,
      repurchaseCustomers: 0,
      repurchaseProfit: 0,
      repurchaseRevenue: 0,
      repurchaseOrders: 0,
    });
    expect(analysis.customers).toEqual([]);
    expect(analysis.topProfit).toEqual([]);
    expect(analysis.tiers.every((tier) => tier.count === 0 && tier.profit === 0)).toBe(
      true,
    );
    expect(analysis.insight).toContain("还没有复购客户");
    expect(summarizeRepurchaseRows([])).toEqual({
      customers: 0,
      orders: 0,
      revenue: 0,
      profit: 0,
    });
  });

  it("只有一单客户时不计入复购", () => {
    const analysis = buildRepurchaseAnalysis(
      [sale("1", "新客", "2026-10-01", 100_00, 10_00)],
      [cust("n", "新客")],
      "2026-10-15",
    );
    expect(analysis.overview.payingCustomers).toBe(1);
    expect(analysis.overview.repurchaseCustomers).toBe(0);
  });
});
