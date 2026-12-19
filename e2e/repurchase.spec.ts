import { test, expect, type Page } from "@playwright/test";

const instant = "2026-10-22T04:00:00.000Z";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(instant));
  await page.addInitScript(() => sessionStorage.setItem("zhangyuge-demo", "true"));
});

async function openDemo(page: Page, hash = "./#/dashboard") {
  await page.goto(hash);
}

test("首页快捷入口进入复购分析，侧栏位于销售明细与客户日程之间", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openDemo(page);
  const ranking = page.locator(".customer-ranking");
  await expect(ranking.getByRole("button", { name: "查看复购分析 →" })).toBeVisible();
  await ranking.getByRole("button", { name: "查看复购分析 →" }).click();
  await expect(page.getByRole("heading", { name: "复购分析" })).toBeVisible();
  await expect(page).toHaveURL(/#\/repurchase/);

  const nav = page.locator("aside.sidebar .nav-sub");
  const labels = await nav.getByRole("button").allTextContents();
  const details = labels.findIndex((text) => text.includes("销售明细"));
  const repurchase = labels.findIndex((text) => text.includes("复购分析"));
  const calendar = labels.findIndex((text) => text.includes("客户日程"));
  expect(details).toBeGreaterThanOrEqual(0);
  expect(repurchase).toBe(details + 1);
  expect(calendar).toBe(repurchase + 1);
});

test("复购分析页展示总览、分层、筛选、搜索、排序，并可点客户进入详情", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openDemo(page, "./#/repurchase");
  await expect(page.getByRole("heading", { name: "复购分析" })).toBeVisible();
  await expect(page.getByText("复购客户数（≥2 单）")).toBeVisible();
  await expect(page.getByText("跨月复购客户（≥2 个月）")).toBeVisible();
  await expect(page.getByText("复购贡献毛利")).toBeVisible();
  await expect(page.getByText("复购贡献营收")).toBeVisible();
  await expect(page.getByRole("heading", { name: "毛利 Top 10 复购客户" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "按累计毛利 5 档分层" })).toBeVisible();
  await expect(page.getByText("关键发现：")).toBeVisible();

  const all = page.getByRole("tab", { name: /全部复购/ });
  await expect(all).toBeVisible();
  await expect(page.getByRole("tab", { name: /跨月复购/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /高毛利/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /本月活跃/ })).toBeVisible();

  const table = page.locator(".repurchase-table");
  await expect(table).toBeVisible();
  const firstName = (await table.locator(".repurchase-customer").first().innerText()).replace(
    /\s+/g,
    "",
  );
  expect(firstName.length).toBeGreaterThan(0);

  await page.getByRole("tab", { name: /跨月复购/ }).click();
  await expect(page.getByRole("tab", { name: /跨月复购/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("tab", { name: /全部复购/ }).click();

  await page.getByLabel("搜客户名或产品").fill("小林");
  await expect(table.getByRole("button", { name: /小林/ })).toBeVisible();
  await page.getByLabel("搜客户名或产品").fill("");

  await page.getByLabel("复购明细排序").selectOption("recent");
  await expect(page.getByLabel("复购明细排序")).toHaveValue("recent");
  await page.getByLabel("复购明细排序").selectOption("profit");

  await expect(page.locator(".repurchase-table-foot")).toContainText("当前显示");
  await expect(page.locator(".repurchase-table-foot")).toContainText("合计");

  await table.locator(".repurchase-customer").first().click();
  await expect(page).toHaveURL(/#\/customer/);
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.getByText("客户日程").first()).toBeVisible();
});

test("手机宽度下复购分析页可打开且不横向撑破", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDemo(page, "./#/repurchase");
  await expect(page.getByRole("heading", { name: "复购分析" })).toBeVisible();
  await expect(page.getByText("复购客户数（≥2 单）")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  ).toBe(true);
});
