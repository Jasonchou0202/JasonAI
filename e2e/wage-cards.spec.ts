import { expect, test, type Page } from "@playwright/test";

// 示例账本的报销记录在 2026 年 11 月；报销页默认打开当前月。
async function openNovember2026(page: Page) {
  const nav = page.locator(".exp-month-nav");
  const label = nav.locator("strong");
  const target = "2026 年 11 月";
  for (let i = 0; i < 24; i++) {
    const current = ((await label.innerText()) || "").replace(/\s+/g, " ").trim();
    if (current === target) return;
    await nav.getByRole("button", { name: "上个月" }).click();
    await expect(label).not.toHaveText(current);
  }
  await expect(label).toHaveText(target);
}

async function openMonth(page: Page, target: string) {
  const nav = page.locator(".exp-month-nav");
  const label = nav.locator("strong");
  for (let i = 0; i < 24; i++) {
    const current = ((await label.innerText()) || "").replace(/\s+/g, " ").trim();
    if (current === target) return;
    const goingBack = current > target;
    await nav.getByRole("button", { name: goingBack ? "上个月" : "下个月" }).click();
    await expect(label).not.toHaveText(current);
  }
  await expect(label).toHaveText(target);
}

// 工资卡与报销状态（报销预览示例账本，只在本机内存，不连云端）
test.describe("看板工资卡 / 报销状态可选", () => {
  test("看板：本月利润总额 + 本阶段每人应得工资 + 五张同尺寸工资卡；不再有十天应得利润", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-29T04:00:00.000Z"));
    await page.goto("?expense-preview=reset#/dashboard");
    await expect(page.getByText("本阶段工资结算")).toBeVisible();
    await expect(page.locator(".dash-hero-label")).toHaveText("本月利润总额");
    await expect(page.locator(".wage-hl > div")).toHaveCount(2);
    const cards = page.locator(".wage-card");
    await expect(cards).toHaveCount(5);
    await expect(cards.locator("h3")).toHaveText(["当前十天应得工资", "每人结余", "本阶段需补发款", "本月累计所得工资", "本年度累计所得工资"]);
    await expect(page.getByText("各十天应得工资之和").first()).toBeVisible();
    await expect(page.getByText("12月 21–31 日")).toBeVisible();
    const sizes = await cards.evaluateAll((els) => els.map((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]));
    expect(new Set(sizes.map((s) => s.join("x"))).size).toBe(1);
    const colors = await cards.locator("h3").evaluateAll((els) => els.map((e) => getComputedStyle(e).color));
    expect(colors).toEqual(["rgb(158, 42, 30)", "rgb(46, 125, 79)", "rgb(43, 95, 168)", "rgb(107, 63, 160)", "rgb(31, 26, 23)"]);
    await expect(page.getByText("十天应得利润")).toHaveCount(0);
    await expect(page.getByText("本段垫付")).toHaveCount(0);
    // 补发款两人相加为 0：一个需补发、一个需退回（或都已结清）
    const tags = await page.locator(".wage-due em").allTextContents();
    expect(tags.sort()).toEqual(tags.includes("已结清") ? ["已结清", "已结清"] : ["需补发", "需退回"]);
  });

  test("报销记账：删掉本段垫付、已出账合计、利润对照；状态可选 未报销 / 已报销 并保存", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-29T04:00:00.000Z"));
    await page.goto("?expense-preview=reset#/expenses");
    await expect(page.getByRole("heading", { name: "报销记账" })).toBeVisible();
    await openNovember2026(page);
    await expect(page.locator(".exp-lead-full")).toContainText("十天合账");
    await expect(page.getByRole("heading", { name: "1–10 日" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "11–20 日" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "21–月末" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "1–15 日" })).toHaveCount(0);
    await expect(page.getByText("本段垫付")).toHaveCount(0);
    await expect(page.getByText("已出账合计")).toHaveCount(0);
    await expect(page.getByText("利润对照")).toHaveCount(0);
    await expect(page.getByText("结算提示")).toHaveCount(0);
    const select = page.locator("table.exp-table select.exp-reimb.pending_reimburse").first();
    await expect(select).toBeVisible();
    const row = select.locator("xpath=ancestor::tr");
    const key = await row.locator("td").nth(0).innerText() + (await row.locator("td").nth(3).innerText());
    expect(await select.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(192, 57, 43)");
    await select.selectOption("reimbursed");
    const after = page.locator("table.exp-table tr").filter({ hasText: key.slice(0, 5) }).locator("select.exp-reimb.reimbursed");
    await expect(after.first()).toBeVisible();
    expect(await after.first().evaluate((e) => getComputedStyle(e).color)).toBe("rgb(46, 125, 79)");
    // 重新打开（不重置账本）仍是已报销：已存进账本。再次进入仍默认当前月，先回到 11 月。
    await page.goto("?expense-preview=1#/expenses");
    await expect(page.getByRole("heading", { name: "报销记账" })).toBeVisible();
    await openNovember2026(page);
    await expect(page.locator("table.exp-table select.exp-reimb.reimbursed").first()).toBeVisible();
    // 待确认的不能选
    await expect(page.locator("table.exp-table .exp-status.pending_confirm").first()).toBeVisible();
  });

  test("2027 年 1 月起看板和报销记账改成半月两段", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2027-01-20T04:00:00.000Z"));
    await page.goto("?expense-preview=reset#/dashboard");
    await expect(page.getByText("本阶段工资结算")).toBeVisible();
    await expect(page.locator(".wage-card h3")).toHaveText(["当前半月应得工资", "每人结余", "本阶段需补发款", "本月累计所得工资", "本年度累计所得工资"]);
    await expect(page.getByText("1月 16–31 日")).toBeVisible();
    await expect(page.getByText("各半月应得工资之和").first()).toBeVisible();
    await expect(page.getByText("各阶段应得工资之和").first()).toBeVisible();
    await page.goto("?expense-preview=1#/expenses");
    await expect(page.getByRole("heading", { name: "报销记账" })).toBeVisible();
    await openMonth(page, "2027 年 1 月");
    await expect(page.locator(".exp-lead-full")).toContainText("半月合账");
    await expect(page.getByRole("heading", { name: "1–15 日" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "16–月末" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "1–10 日" })).toHaveCount(0);
    await openMonth(page, "2026 年 12 月");
    await expect(page.locator(".exp-lead-full")).toContainText("十天合账");
    await expect(page.getByRole("heading", { name: "21–月末" })).toBeVisible();
  });
});
