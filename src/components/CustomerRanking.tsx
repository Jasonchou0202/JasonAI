import { useState } from "react";
import { ChevronLeft, ChevronRight, ArrowUpRight, Users } from "lucide-react";
import type { Api, RankPeriod, RankPeriodType } from "../domain/model";
import { money } from "../domain/finance";
import {
  displayCustomerName,
  rankPeriodLabel,
  shiftRankPeriod,
} from "../domain/customers";
import {
  currentMonth,
  useCustomerQuery,
  type CustomerRankingData,
} from "../lib/customer-ui";
import { Empty, ErrorNote, Loading, Money } from "./ui";
import { TIERS, TIER_RULES, tierCounts, tierOf, NEW_RULE_TEXT, type Tier } from "../domain/insights";
import { QuadrantBlocks, TierBadge, useInsights } from "../lib/insights-ui";
import "../customer.css";
import "../repurchase.css";
import { ZhDateHint } from "../lib/members-ui";

const PERIOD_TABS: { type: RankPeriodType; label: string }[] = [
  { type: "all", label: "全部" },
  { type: "month", label: "月" },
  { type: "quarter", label: "季" },
  { type: "half", label: "半年" },
  { type: "year", label: "年" },
];
/** 核心客户首屏完整显示的名次数 */
export const FIRST_SCREEN = 10;
const PROFIT_LABEL: Record<RankPeriodType, string> = {
  all: "累计利润",
  month: "月利润",
  quarter: "季利润",
  half: "半年利润",
  year: "年利润",
};

export function CustomerRanking({
  api,
  version,
  onCustomer,
  allProfit,
  onAllProfit,
  onOpenRepurchase,
}: {
  api: Api;
  version: number;
  onCustomer: (id: string, month: string) => void;
  /** 生意概览传入：全部销售的累计利润，显示在标题右侧 */
  allProfit?: number;
  onAllProfit?: () => void;
  onOpenRepurchase?: () => void;
}) {
  const [period, setPeriod] = useState<RankPeriod>({ type: "all" });
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [refresh, setRefresh] = useState(0);
  const { data, error, loading } = useCustomerQuery<CustomerRankingData>(
    api,
    "customers.ranking",
    { period },
    version,
    refresh,
  );
  function currentValue(type: RankPeriodType): string {
    if (type === "month") return currentMonth();
    const beijing = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const year = beijing.getUTCFullYear();
    const month = beijing.getUTCMonth() + 1;
    if (type === "year") return String(year);
    if (type === "quarter")
      return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
    return `${year}-H${month <= 6 ? 1 : 2}`;
  }
  function changeType(type: RankPeriodType) {
    if (type === period.type) return;
    setExpanded(false);
    setPeriod(
      type === "all" ? { type: "all" } : { type, value: currentValue(type) },
    );
  }
  function shift(delta: number) {
    setExpanded(false);
    setPeriod(shiftRankPeriod(period, delta));
  }
  function changeMonth(value: string) {
    if (/^\d{4}-\d{2}$/.test(value)) {
      setExpanded(false);
      setPeriod({ type: "month", value });
    }
  }
  const { insights } = useInsights();
  const [tier, setTier] = useState<Tier | "all">("all");
  const counts = insights ? tierCounts(insights.customerProfit) : undefined;
  const profitOf = (id: string) => insights?.customerProfit.get(id);
  const query = search.trim().toLocaleLowerCase();
  const items = data?.items.filter((row) => {
    if (tier !== "all" && (profitOf(row.customerId) === undefined || tierOf(profitOf(row.customerId)!) !== tier)) return false;
    if (!query) return true;
    return [row.name, ...row.aliases, ...row.products.map((p) => p.name)]
      .map((text) => text.toLocaleLowerCase())
      .join(" ")
      .includes(query);
  });
  const full = expanded || Boolean(query) || tier !== "all";
  const rows = full ? items : items?.slice(0, FIRST_SCREEN);
  // 第 11 名起：未展开时只显示一行小头像 + 名字
  const rest = full ? [] : (items?.slice(FIRST_SCREEN) ?? []);
  const open = (customerId: string) =>
    onCustomer(customerId, period.type === "month" ? period.value! : "all");
  return (
    <section className="panel customer-ui customer-ranking">
      <div className="panel-heading customer-heading">
        <div>
          <h2>
            <Users size={17} /> 核心客户
          </h2>
          <p>全部客户按利润排行，支持全部 / 月 / 季 / 半年 / 年</p>
        </div>
        <div className="customer-heading-actions">
          {onOpenRepurchase && (
            <button
              type="button"
              className="repurchase-jump"
              onClick={onOpenRepurchase}
            >
              查看复购分析 →
            </button>
          )}
          {allProfit !== undefined && (
            <button
              className="customer-all-profit"
              onClick={onAllProfit}
              aria-label={`累计利润 ${money(allProfit)} 元，查看全部明细`}
            >
              <span>累计利润</span>
              <strong>¥{money(allProfit)}</strong>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className="customer-pad">
        <div className="ranking-controls">
          <div className="period-tabs" role="tablist" aria-label="排行周期">
            {PERIOD_TABS.map((tab) => (
              <button
                key={tab.type}
                role="tab"
                aria-selected={period.type === tab.type}
                className={period.type === tab.type ? "selected" : ""}
                onClick={() => changeType(tab.type)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="ranking-period">
            {period.type !== "all" && (
              <button
                className="icon-button"
                aria-label="排行上一周期"
                onClick={() => shift(-1)}
              >
                <ChevronLeft size={18} />
              </button>
            )}
            {period.type === "month" ? (
              <input
                type="month"
                aria-label="排行月份"
                value={period.value || currentMonth()}
                onChange={(e) => changeMonth(e.target.value)}
              />
            ) : (
              <strong className="ranking-period-label">
                {rankPeriodLabel(period)}
              </strong>
            )}
            {period.type === "month" && (
              <ZhDateHint value={period.value || currentMonth()} kind="month" />
            )}
            {period.type !== "all" && (
              <button
                className="icon-button"
                aria-label="排行下一周期"
                onClick={() => shift(1)}
              >
                <ChevronRight size={18} />
              </button>
            )}
          </div>
          <input
            type="search"
            className="ranking-search"
            aria-label="搜索客户或商品"
            placeholder="搜索客户或商品"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {counts && (
          <div className="tier-summary">
            <div className="tier-chips" role="group" aria-label="按客户等级筛选">
              <button className={tier === "all" ? "selected" : ""} aria-pressed={tier === "all"} onClick={() => setTier("all")}>全部 · <b>{TIERS.reduce((n, t) => n + counts[t], 0)}</b></button>
              {TIERS.map((t) => (
                <button key={t} className={`tier-chip tier-${t} ${tier === t ? "selected" : ""}`} aria-pressed={tier === t} onClick={() => setTier(tier === t ? "all" : t)}>
                  {t} · <b>{counts[t]}</b>
                </button>
              ))}
            </div>
            <details className="tier-legend">
              <summary>客户等级说明</summary>
              <ul>
                {TIER_RULES.map((r) => (
                  <li key={r.tier} className={`tier-${r.tier}`}><span className={`tier-badge tier-${r.tier}`}>{r.tier}</span>{r.label}</li>
                ))}
              </ul>
              <p>按每位客户（合并后）全部有效销售的累计纯利划分，不随上方周期变化。右侧四个色块表示该客户在客户 × 产品矩阵的四个色块是否有成交，灰色为待开拓；{NEW_RULE_TEXT}。</p>
            </details>
          </div>
        )}
        {error && (
          <>
            <ErrorNote>{error}</ErrorNote>
            <button
              className="text-button"
              onClick={() => setRefresh((v) => v + 1)}
            >
              重新读取
            </button>
          </>
        )}
        {loading && <Loading />}
        {!loading && data && (
          <>
            <div className="customer-summary">
              <span>{data.totals.count} 笔成交</span>
              <span>
                {period.type === "all" && allProfit !== undefined
                  ? "客户利润合计"
                  : PROFIT_LABEL[period.type]}{" "}
                <strong>¥{money(data.totals.profit)}</strong>
              </span>
            </div>
            {rows?.length ? (
              <ol className="customer-ranks">
                {rows.map((row) => (
                  <li key={row.customerId}>
                    <button
                      className="customer-rank-link"
                      onClick={() => open(row.customerId)}
                    >
                      <span
                        className={`customer-rank-number ${row.rank <= 3 ? "top" : ""}`}
                      >
                        {String(row.rank).padStart(2, "0")}
                      </span>
                      <span className="customer-rank-name">
                        <span className="customer-name-with-badge">
                          <TierBadge profit={profitOf(row.customerId)} />
                          <strong>{displayCustomerName(row.name)}</strong>
                          {(row.pendingTaskCount ?? 0) > 0 && (
                            <span
                              className="customer-pending-badge"
                              role="status"
                              aria-label={`${row.pendingTaskCount} 条未完成日程`}
                              title={`${row.pendingTaskCount} 条未完成日程（含逾期和未来）`}
                            >
                              {row.pendingTaskCount > 99
                                ? "99+"
                                : row.pendingTaskCount}
                            </span>
                          )}
                        </span>
                        <small>
                          {row.aliases
                            .filter((a) => a !== row.name)
                            .map(displayCustomerName)
                            .filter((a) => a !== displayCustomerName(row.name))
                            .slice(0, 2)
                            .join(" / ") || `${row.totals.count} 笔成交`}
                        </small>
                      </span>
                      <span className="customer-rank-profit">
                        {insights && <QuadrantBlocks has={insights.customerQuadrants.get(row.customerId)} />}
                        <Money value={row.totals.profit} />
                        <span className="customer-rank-action">
                          管理日程 <ArrowUpRight size={13} />
                        </span>
                      </span>
                    </button>
                    {row.products.length > 0 && (
                      <p className="customer-products-line">
                        {row.products
                          .slice(0, 2)
                          .map((product) => product.name)
                          .join(" · ")}
                        {row.products.length > 2 &&
                          ` 等 ${row.products.length} 种`}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <Empty
                title={query || tier !== "all" ? "没有匹配的客户" : "这个周期还没有客户成交"}
              >
                {query
                  ? "换个关键词，或清空搜索。"
                  : "记录客户名称后，就能看到利润排行。"}
              </Empty>
            )}
            {rest.length > 0 && (
              <div className="customer-rest" aria-label={`第 ${FIRST_SCREEN + 1} 名起的 ${rest.length} 位客户`}>
                <span className="customer-rest-label">第 {FIRST_SCREEN + 1} 名起 · {rest.length} 位</span>
                <ul className="customer-rest-strip">
                  {rest.map((row) => {
                    const name = displayCustomerName(row.name);
                    return (
                      <li key={row.customerId}>
                        <button
                          type="button"
                          className="customer-rest-chip"
                          title={`第 ${row.rank} 名 · ${name} · ¥${money(row.totals.profit)}`}
                          aria-label={`第 ${row.rank} 名 ${name}，利润 ${money(row.totals.profit)} 元，管理日程`}
                          onClick={() => open(row.customerId)}
                        >
                          <span className="customer-avatar" aria-hidden="true">
                            {Array.from(name)[0] ?? "?"}
                          </span>
                          <span className="customer-rest-name">{name}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {!query && tier === "all" && data.items.length > FIRST_SCREEN && (
              <button
                className="text-button customer-expand"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded
                  ? `收起至前 ${FIRST_SCREEN} 位`
                  : `查看全部 ${data.items.length} 位客户`}
              </button>
            )}
            <div className="customer-summary customer-unassigned">
              <span>未填写客户 · {data.unassigned.count} 笔</span>
              <span>利润 ¥{money(data.unassigned.profit)}</span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
