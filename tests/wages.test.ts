import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Sale } from "../src/domain/model";
import type { Expense } from "../src/domain/expenses";
import { decadeWages, saleOwner, settleMonth, wageBoard } from "../src/domain/expenses";
import { dueText, yen } from "../src/components/WageCards";
import { MemoryStore } from "../server/memory-store";
import { handle } from "../server/handler";
import type { Context } from "../server/service";
import type { TeamConfig } from "../server/team";

const yuan = (n: number) => n * 100;
const OWNER = "demo";
const ZHOU = "demo-zhou";
const PEOPLE = { ownerUid: OWNER, ownerName: "章鱼哥", partnerUid: ZHOU, partnerName: "周诗懿" };

let n = 0;
function sale(date: string, revenue: number, cost: number, who: string | undefined, paidBy?: string, deletedAt: string | null = null): Sale {
  n += 1;
  return {
    id: `s${n}`, productId: "p", productName: "示例商品", customer: "示例客户", date,
    revenue: yuan(revenue), cost: yuan(cost), note: "", createdAt: `${date}T00:00:00.000Z`, updatedAt: `${date}T00:00:00.000Z`,
    deletedAt, revision: 1, ...(who ? { createdBy: who } : {}), ...(paidBy ? { paidBy } : {}),
  };
}
function exp(date: string, amount: number, paidBy: string, status: Expense["status"], deletedAt: string | null = null): Expense {
  n += 1;
  return {
    id: `e${n}`, date, amount: yuan(amount), categoryId: "cat-phone", categoryName: "话费", paidBy, hasInvoice: false, note: "",
    status, createdAt: `${date}T00:00:00.000Z`, updatedAt: `${date}T00:00:00.000Z`, deletedAt, revision: 1,
  };
}

/** 示意图同款数据：下半月里 11/21 起章鱼哥收 14,000 进 4,800 报销 300；周诗懿收 8,000 进 3,000 报销 500 */
function mockupData() {
  const sales = [
    sale("2026-11-22", 9000, 3000, OWNER),
    sale("2026-11-25", 5000, 1800, OWNER),
    sale("2026-11-23", 8000, 3000, ZHOU),
    // 上半月：分成起算前，利润全归章鱼哥
    sale("2026-11-05", 12000, 4000, OWNER),
    sale("2026-11-15", 18000, 6000, ZHOU),
    // 往月
    sale("2026-09-15", 10000, 2000, OWNER),
    sale("2026-10-15", 20000, 5000, OWNER),
    // 已删除的不算
    sale("2026-11-26", 99999, 1, ZHOU, undefined, "2026-11-27T00:00:00.000Z"),
  ];
  const expenses = [
    exp("2026-11-24", 300, OWNER, "pending_reimburse"),
    exp("2026-11-28", 500, ZHOU, "reimbursed"),
    exp("2026-11-29", 180, ZHOU, "pending_confirm"), // 待审批不算
    exp("2026-11-29", 999, OWNER, "rejected"), // 驳回不算
    exp("2026-11-29", 777, ZHOU, "reimbursed", "2026-11-29T05:00:00.000Z"), // 删除不算
    exp("2026-11-16", 200, ZHOU, "reimbursed"), // 起算前周诗懿的报销照退，算进她当段工资
  ];
  return { sales, expenses };
}

describe("工资卡公式", () => {
  it("当前半月：应得工资 = 四六分成 + 本人已审批报销；结余 = 本人收款 − 本人进货；补发 = 应得 − 结余", () => {
    const { sales, expenses } = mockupData();
    const b = wageBoard("2026-11-30", sales, expenses, PEOPLE, true);
    expect(b.decade.from).toBe("2026-11-16");
    expect(b.decade.to).toBe("2026-11-30");
    // 下半月跨 11-21：利润 = 22,000 − 7,800 − 1,000 = 13,200；11-16 报销 200 在起算前，全从章鱼哥利润里扣
    expect(b.decadeProfit).toBe(yuan(13200));
    expect(b.owner).toMatchObject({ share: -1, profitPart: yuan(7840), approvedExpense: yuan(300), wage: yuan(8140) });
    expect(b.partner).toMatchObject({ share: -1, profitPart: yuan(5360), approvedExpense: yuan(700), wage: yuan(6060) });
    expect(b.owner).toMatchObject({ received: yuan(14000), cost: yuan(4800), balance: yuan(9200), due: yuan(-1060) });
    expect(b.partner).toMatchObject({ received: yuan(8000), cost: yuan(3000), balance: yuan(5000), due: yuan(1060) });
    // 两人补发相加为 0：钱只在两人之间流动
    expect(b.owner.due + b.partner.due).toBe(0);
    expect(b.owner.wage + b.partner.wage).toBe(b.owner.balance + b.partner.balance);
  });

  it("本月累计 = 本月各半月应得工资之和；起算前利润全归章鱼哥，周诗懿只拿回自己已审批的报销", () => {
    const { sales, expenses } = mockupData();
    const b = wageBoard("2026-11-30", sales, expenses, PEOPLE, true);
    // 上半月：利润 8,000 + 12,000 = 20,000 全归章鱼哥
    // 下半月：11-16 报销 200 使起算前利润 −200，周诗懿报销 200；21 日起利润 13,400 六四分
    expect(b.owner.month).toBe(yuan(20000 + 8140));
    expect(b.partner.month).toBe(yuan(6060));
    // 本月利润总额 = 两段实际利润之和，且与改半月前的月合计相同
    expect(b.monthProfit).toBe(yuan(20000 + 13200));
    expect(b.monthProfit).toBe(yuan(8000 + 11800 + 13400));
    expect(b.owner.month).toBe(yuan(8000 + 11800 + 8340));
    expect(b.partner.month).toBe(yuan(200 + 5860));
    const settled = settleMonth("2026-11", "2026-11-30", sales.filter((s) => !s.deletedAt), expenses, PEOPLE, true);
    expect(settled.decades).toHaveLength(2);
    const sum = settled.decades.map((d) => decadeWages(d, expenses, PEOPLE)).reduce((a, w) => a + w.owner, 0);
    expect(sum).toBe(b.owner.month);
  });

  it("本年度累计从本年有数据的首月起，逐月相加", () => {
    const { sales, expenses } = mockupData();
    const b = wageBoard("2026-11-30", sales, expenses, PEOPLE, true);
    expect(b.yearFrom).toBe("2026-09");
    expect(b.owner.year).toBe(b.owner.month + yuan(8000) + yuan(15000));
    expect(b.partner.year).toBe(b.partner.month);
  });

  it("不跨年：去年的数据不计入本年度", () => {
    const sales = [sale("2025-12-25", 5000, 1000, OWNER), sale("2026-01-05", 3000, 1000, OWNER)];
    const b = wageBoard("2026-01-06", sales, [], PEOPLE, true);
    expect(b.yearFrom).toBe("2026-01");
    expect(b.owner.year).toBe(yuan(2000));
  });

  it("没有数据时全是 0，不报错", () => {
    const b = wageBoard("2026-12-03", [], [], PEOPLE, true);
    expect(b.decade.label).toBe("12月 1–15 日");
    expect([b.owner.wage, b.owner.balance, b.owner.due, b.owner.month, b.owner.year]).toEqual([0, 0, 0, 0, 0]);
    expect(b.yearFrom).toBe("2026-12");
  });

  it("月中上半月：未到的下半月不计入本月累计", () => {
    const sales = [sale("2026-12-02", 1000, 0, OWNER), sale("2026-12-25", 50000, 0, OWNER)];
    const b = wageBoard("2026-12-05", sales, [], PEOPLE, true);
    expect(b.decade.label).toBe("12月 1–15 日");
    expect(b.owner.month).toBe(yuan(600));
    expect(b.partner.month).toBe(yuan(400));
  });

  it("15 日仍算上半月，16 日进入下半月；28/29/30/31 都落在下半月", () => {
    expect(wageBoard("2026-12-15", [sale("2026-12-15", 1000, 0, OWNER)], [], PEOPLE, true).decade).toMatchObject({ from: "2026-12-01", to: "2026-12-15" });
    expect(wageBoard("2026-12-16", [sale("2026-12-16", 1000, 0, OWNER)], [], PEOPLE, true).decade).toMatchObject({ from: "2026-12-16", to: "2026-12-31" });
    expect(wageBoard("2026-02-28", [], [], PEOPLE, true).decade.to).toBe("2026-02-28");
    expect(wageBoard("2028-02-29", [], [], PEOPLE, true).decade.to).toBe("2028-02-29");
    expect(wageBoard("2026-04-30", [], [], PEOPLE, true).decade.to).toBe("2026-04-30");
    expect(wageBoard("2026-12-31", [], [], PEOPLE, true).decade.to).toBe("2026-12-31");
  });

  it("整月已分成时，半月各自四舍五入，月工资等于两段之和；本月利润仍等于全月销售利润减报销", () => {
    // 利润按分计：上半月 101、下半月 202。各段分别 round(利润×60%)，月工资是两段之和
    const sales = [
      { ...sale("2026-12-10", 1, 0, OWNER), revenue: 101, cost: 0 },
      { ...sale("2026-12-16", 1, 0, OWNER), revenue: 101, cost: 0 },
      { ...sale("2026-12-21", 1, 0, OWNER), revenue: 101, cost: 0 },
    ];
    const b = wageBoard("2026-12-31", sales, [], PEOPLE, true);
    expect(b.monthProfit).toBe(303);
    expect(b.owner.month + b.partner.month).toBe(303);
    const settled = settleMonth("2026-12", "2026-12-31", sales, [], PEOPLE, true);
    expect(settled.decades[0].owner.amount).toBe(61);
    expect(settled.decades[1].profit).toBe(202);
    expect(settled.decades[1].owner.amount).toBe(121);
    expect(b.owner.month).toBe(182);
    expect(b.partner.month).toBe(121);
    expect(b.owner.month).toBe(settled.decades[0].owner.amount + settled.decades[1].owner.amount);
    expect(b.partner.month).toBe(settled.decades[0].partner.amount + settled.decades[1].partner.amount);
  });

  it("销售归属：选了「谁的」按 paidBy，否则按录入人；旧数据没录入人算章鱼哥", () => {
    expect(saleOwner({ createdBy: "real-zhou-uid", paidBy: ZHOU }, PEOPLE)).toBe(ZHOU);
    expect(saleOwner({ createdBy: ZHOU }, PEOPLE)).toBe(ZHOU);
    expect(saleOwner({ createdBy: OWNER, paidBy: OWNER }, PEOPLE)).toBe(OWNER);
    expect(saleOwner({}, PEOPLE)).toBe(OWNER);
    expect(saleOwner({ createdBy: "someone-else" }, PEOPLE)).toBe(OWNER);
  });

  it("补发款文字：正数需补发、负数需退回、0 已结清", () => {
    expect(dueText(yuan(860))).toEqual({ value: "¥860", tag: "需补发" });
    expect(dueText(yuan(-860))).toEqual({ value: "−¥860", tag: "需退回" });
    expect(dueText(0)).toEqual({ value: "¥0", tag: "已结清" });
    expect(yen(123456)).toBe("¥1,235"); // 与全站一致：显示到元
  });
});

describe("云函数 expenses.shares 带工资卡；报销状态可在未报销 / 已报销间切换", () => {
  const NOW = "2026-11-30T10:00:00.000Z";
  const hash = async (s: string) => createHash("sha256").update(s).digest("hex");
  const ON: TeamConfig = { membersEnabled: true, auditEnabled: true, expensesEnabled: true };
  const ctx = (uid: string | null): Context => ({ uid, ownerUid: OWNER, now: () => NOW, hash });
  const seed = () => {
    const s = new MemoryStore();
    s.data.members[ZHOU] = { uid: ZHOU, name: "周诗懿", status: "active", inviteId: "inv", createdAt: NOW, updatedAt: NOW, revision: 1 };
    s.data.expenses["_settings"] = {
      partnerUid: ZHOU, partnerName: "周诗懿",
      categories: [{ id: "cat-phone", name: "话费", preset: true, createdAt: NOW }],
    };
    const { sales, expenses } = mockupData();
    for (const r of sales) s.data.sales[r.id] = r;
    for (const r of expenses) s.data.expenses[r.id] = r;
    return s;
  };
  const caller = (s: MemoryStore) => (uid: string | null, action: string, payload: unknown = {}) =>
    handle(() => s, ctx(uid), { action, payload }, undefined, undefined, ON) as Promise<any>;

  it("管理员和授权成员拿到同一份工资卡", async () => {
    const s = seed();
    const call = caller(s);
    const a = await call(OWNER, "expenses.shares");
    const m = await call(ZHOU, "expenses.shares");
    expect(a.ok).toBe(true);
    expect(a.data.wages.owner.wage).toBe(yuan(8140));
    expect(a.data.wages.partner.due).toBe(yuan(1060));
    expect(m.data.wages).toEqual(a.data.wages);
  });

  it("管理员把已审批的报销在 未报销 ↔ 已报销 之间切换并保存；其它字段不变，工资不变", async () => {
    const s = seed();
    const call = caller(s);
    const id = (Object.values(s.data.expenses) as Expense[]).find((e) => e.date === "2026-11-24")!.id;
    const before = { ...(s.data.expenses[id] as Expense) };
    const wagesBefore = (await call(OWNER, "expenses.shares")).data.wages;
    const r = await call(OWNER, "expenses.update", { id, requestId: "st1", revision: 1, expense: { status: "reimbursed" } });
    expect(r.ok).toBe(true);
    const after = s.data.expenses[id] as Expense;
    expect(after.status).toBe("reimbursed");
    expect(after.revision).toBe(2);
    expect({ ...after, status: before.status, revision: 1, updatedAt: before.updatedAt, lastMutation: undefined, updatedBy: undefined }).toEqual({ ...before, lastMutation: undefined, updatedBy: undefined });
    expect((await call(OWNER, "expenses.shares")).data.wages).toEqual(wagesBefore);
    const back = await call(OWNER, "expenses.update", { id, requestId: "st2", revision: 2, expense: { status: "pending_reimburse" } });
    expect(back.ok).toBe(true);
    expect((s.data.expenses[id] as Expense).status).toBe("pending_reimburse");
  });

  it("成员不能改已入账记录的状态", async () => {
    const s = seed();
    const call = caller(s);
    const id = (Object.values(s.data.expenses) as Expense[]).find((e) => e.date === "2026-11-28" && !e.deletedAt)!.id;
    const r = await call(ZHOU, "expenses.update", { id, requestId: "st3", revision: 1, expense: { status: "pending_reimburse" } });
    expect(r.ok).toBe(false);
    expect((s.data.expenses[id] as Expense).status).toBe("reimbursed");
  });

  it("管理员改已计入报销的金额后，应得工资按新金额重算；其它字段保持", async () => {
    const s = seed();
    const call = caller(s);
    const id = (Object.values(s.data.expenses) as Expense[]).find((e) => e.date === "2026-11-24")!.id;
    const beforeRow = { ...(s.data.expenses[id] as Expense) };
    const before = (await call(OWNER, "expenses.shares")).data.wages;
    const r = await call(OWNER, "expenses.update", { id, requestId: "amt1", revision: 1, expense: { amount: yuan(400) } });
    expect(r.ok).toBe(true);
    const afterRow = s.data.expenses[id] as Expense;
    expect(afterRow.amount).toBe(yuan(400));
    expect(afterRow.status).toBe("pending_reimburse");
    expect(afterRow.revision).toBe(2);
    expect({ ...afterRow, amount: beforeRow.amount, revision: 1, updatedAt: beforeRow.updatedAt, lastMutation: undefined, updatedBy: undefined }).toEqual({
      ...beforeRow,
      lastMutation: undefined,
      updatedBy: undefined,
    });
    const after = (await call(OWNER, "expenses.shares")).data.wages;
    // 本半月报销 +100：利润少 100，章鱼哥分成少 60、报销多 100，工资 +40；周诗懿分成少 40
    expect(after.owner.approvedExpense).toBe(before.owner.approvedExpense + yuan(100));
    expect(after.owner.wage).toBe(before.owner.wage + yuan(40));
    expect(after.partner.approvedExpense).toBe(before.partner.approvedExpense);
    expect(after.partner.wage).toBe(before.partner.wage - yuan(40));
    expect(after.owner.month).toBe(before.owner.month + yuan(40));
    expect(after.partner.month).toBe(before.partner.month - yuan(40));
    const settled = await call(OWNER, "expenses.settlement", { month: "2026-11" });
    expect(settled.data.decades.find((d: { decade: { from: string } }) => d.decade.from === "2026-11-16").expense).toBe(yuan(1100));
    expect(settled.data.details.find((d: { id: string }) => d.id === id).amount).toBe(yuan(400));
  });

  it("管理员删除已计入报销后，列表不再显示，应得工资不再计入这笔", async () => {
    const s = seed();
    const call = caller(s);
    const id = (Object.values(s.data.expenses) as Expense[]).find((e) => e.date === "2026-11-24")!.id;
    const before = (await call(OWNER, "expenses.shares")).data.wages;
    const del = await call(OWNER, "expenses.delete", { id, requestId: "del1", revision: 1 });
    expect(del.ok).toBe(true);
    expect(del.data.deletedAt).toBeTruthy();
    expect((s.data.expenses[id] as Expense).deletedAt).toBe(NOW);
    const after = (await call(OWNER, "expenses.shares")).data.wages;
    // 去掉章鱼哥 300：利润多 300，他的分成多 180、报销少 300，工资 −120；周诗懿分成多 120
    expect(after.owner.approvedExpense).toBe(before.owner.approvedExpense - yuan(300));
    expect(after.owner.wage).toBe(before.owner.wage - yuan(120));
    expect(after.partner.wage).toBe(before.partner.wage + yuan(120));
    expect(after.owner.month).toBe(before.owner.month - yuan(120));
    const settled = await call(OWNER, "expenses.settlement", { month: "2026-11" });
    expect(settled.data.details.some((d: { id: string }) => d.id === id)).toBe(false);
    expect(settled.data.decades.find((d: { decade: { from: string } }) => d.decade.from === "2026-11-16").expense).toBe(yuan(700));
  });

  it("成员不能改已入账报销，也不能改删别人的；工资不变", async () => {
    const s = seed();
    const call = caller(s);
    const ownId = (Object.values(s.data.expenses) as Expense[]).find((e) => e.date === "2026-11-28" && !e.deletedAt)!.id;
    const otherId = (Object.values(s.data.expenses) as Expense[]).find((e) => e.date === "2026-11-24")!.id;
    (s.data.expenses[ownId] as Expense).createdBy = ZHOU;
    const before = (await call(OWNER, "expenses.shares")).data.wages;
    // 自己录入、但已经入账：仍不能改（不放宽「已入账的记录不能再改」）
    expect(await call(ZHOU, "expenses.update", { id: ownId, requestId: "m1", revision: 1, expense: { amount: yuan(1) } })).toMatchObject({
      ok: false,
      code: "ADMIN_ONLY",
    });
    expect(await call(ZHOU, "expenses.update", { id: otherId, requestId: "m2", revision: 1, expense: { amount: yuan(1) } })).toMatchObject({
      ok: false,
      code: "NOT_OWNER_OF_RECORD",
    });
    expect(await call(ZHOU, "expenses.delete", { id: otherId, requestId: "m3", revision: 1 })).toMatchObject({
      ok: false,
      code: "NOT_OWNER_OF_RECORD",
    });
    expect((s.data.expenses[ownId] as Expense).amount).toBe(yuan(500));
    expect((s.data.expenses[otherId] as Expense).amount).toBe(yuan(300));
    expect((s.data.expenses[ownId] as Expense).deletedAt).toBeNull();
    expect((s.data.expenses[otherId] as Expense).deletedAt).toBeNull();
    expect((await call(OWNER, "expenses.shares")).data.wages).toEqual(before);
  });
});

describe("小程序视图（b2）与网页同一套数", () => {
  it("wageBoardView：五张卡顺序、颜色、补发标签", async () => {
    const b2 = await import("../src/miniapp-b2/index");
    const { sales, expenses } = mockupData();
    const v = b2.wageBoardView(wageBoard("2026-11-30", sales, expenses, PEOPLE, true))!;
    expect(v.cards.map((c) => [c.title, c.color])).toEqual([
      ["当前半月应得工资", "#9E2A1E"],
      ["每人结余", "#2E7D4F"],
      ["本阶段需补发款", "#2B5FA8"],
      ["本月累计所得工资", "#6B3FA0"],
      ["本年度累计所得工资", "#1F1A17"],
    ]);
    expect(v.highlights.map((h) => h.v)).toEqual(["¥8,140", "¥6,060"]);
    expect(v.cards[2].rows.map((r) => [r.name, r.v, r.tag])).toEqual([
      ["章鱼哥", "−¥1,060", "需退回"],
      ["周诗懿", "¥1,060", "需补发"],
    ]);
    expect(v.monthProfit).toBe("¥33,200");
    expect(v.decadeChip).toBe("本阶段 11/16–30 利润 ¥13,200");
    expect(v.cards[0].desc).toContain("11/16–30");
    expect(v.cards[3].desc).toContain("各半月");
    expect(b2.wageBoardView(undefined)).toBeNull();
  });
  it("报销状态：审批通过后显示 未报销 / 已报销，只有管理员可点选；待确认不可选", async () => {
    const b2 = await import("../src/miniapp-b2/index");
    expect(b2.reimburseLabel("pending_reimburse")).toBe("未报销");
    expect(b2.reimburseLabel("reimbursed")).toBe("已报销");
    expect(b2.reimburseLabel("pending_confirm")).toBe("待确认");
    const { expenses } = mockupData();
    const data = {
      month: "2026-11", decades: [], posted: {} as never, pendingCount: 0, compare: [], today: "2026-11-30",
      people: { owner: { uid: OWNER, name: "章鱼哥" }, partner: { uid: ZHOU, name: "周诗懿" } },
      details: expenses.filter((e) => !e.deletedAt).map((e) => ({ ...e, payerName: "x" })),
    };
    const admin = b2.expensesView(data, true, "2026-11");
    expect(admin.details.map((d) => [d.statusText, d.statusEditable, d.canManage])).toEqual([
      ["未报销", true, true], ["已报销", true, true], ["待确认", false, false], ["已驳回", false, false], ["已报销", true, true],
    ]);
    const member = b2.expensesView(data, false, "2026-11");
    expect(member.details.every((d) => !d.statusEditable && !d.canManage)).toBe(true);
    expect("posted" in admin).toBe(false);
    expect("compare" in admin).toBe(false);
  });
});
