import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import type { Api, Customer, Sale } from "../domain/model";
import { money } from "../domain/finance";
import { today } from "../domain/dates";
import {
  REPURCHASE_FILTERS,
  REPURCHASE_SORTS,
  buildRepurchaseAnalysis,
  filterRepurchaseCustomers,
  formatProductList,
  formatShare,
  repurchaseFilterCounts,
  sortRepurchaseCustomers,
  summarizeRepurchaseRows,
  type RepurchaseFilter,
  type RepurchaseSort,
} from "../domain/repurchase";
import { Empty, ErrorNote, Loading, message } from "./ui";
import "../repurchase.css";

const TIER_FILL: Record<string, string> = {
  vip: "vip",
  high: "high",
  potential: "",
  stable: "mid",
  entry: "low",
};

export function RepurchaseAnalysis({
  api,
  version,
  onCustomer,
}: {
  api: Api;
  version: number;
  onCustomer: (id: string, month?: string) => void;
}) {
  const [sales, setSales] = useState<Sale[]>();
  const [customers, setCustomers] = useState<Customer[]>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<RepurchaseFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<RepurchaseSort>("profit");

  useEffect(() => {
    let live = true;
    setError("");
    Promise.all([
      api.call<Sale[]>("export", {}),
      api.call<Customer[]>("customers.list", {}),
    ])
      .then(([nextSales, nextCustomers]) => {
        if (!live) return;
        setSales(nextSales);
        setCustomers(nextCustomers);
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [api, version]);

  const analysis = useMemo(() => {
    if (!sales || !customers) return null;
    try {
      return buildRepurchaseAnalysis(sales, customers, today());
    } catch (e) {
      return e instanceof Error ? e : new Error("复购统计失败");
    }
  }, [sales, customers]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!analysis) return <Loading />;
  if (analysis instanceof Error) return <ErrorNote>{analysis.message}</ErrorNote>;

  const counts = repurchaseFilterCounts(analysis.customers);
  const visible = sortRepurchaseCustomers(
    filterRepurchaseCustomers(analysis.customers, filter, query),
    sort,
  );
  const summary = summarizeRepurchaseRows(visible);
  const topMax = Math.max(...analysis.topProfit.map((row) => row.profit), 1);
  const tierMax = Math.max(...analysis.tiers.map((tier) => Math.abs(tier.profit)), 1);
  const { overview } = analysis;

  const openCustomer = (id: string | null) => {
    if (id) onCustomer(id, "all");
  };

  return (
    <div className="repurchase-page">
      <div className="page-heading repurchase-heading">
        <div>
          <h1>复购分析</h1>
          <p className="subtle">
            全周期老客留存、毛利分层与高价值复购池 · 点击任意客户名直达客户详情与回访日程
          </p>
        </div>
        <div className="repurchase-clean-badge">
          已复用现有别名合并 · 自动归并客户名前「✅」与末尾 IP（只做统计归并，不改原订单）
        </div>
      </div>

      <section className="repurchase-kpis" aria-label="复购总览">
        <article className="repurchase-kpi">
          <div className="repurchase-kpi-label">复购客户数（≥2 单）</div>
          <div className="repurchase-kpi-val coral">{overview.repurchaseCustomers} 人</div>
          <div className="repurchase-kpi-sub">
            占全部 {overview.payingCustomers} 位成交客户的{" "}
            {formatShare(overview.repurchaseCustomers, overview.payingCustomers)}
          </div>
        </article>
        <article className="repurchase-kpi">
          <div className="repurchase-kpi-label">跨月复购客户（≥2 个月）</div>
          <div className="repurchase-kpi-val">{overview.crossMonthCustomers} 人</div>
          <div className="repurchase-kpi-sub">
            占全部客户 {formatShare(overview.crossMonthCustomers, overview.payingCustomers)} ·
            持续月度留存
          </div>
        </article>
        <article className="repurchase-kpi">
          <div className="repurchase-kpi-label">复购贡献毛利</div>
          <div className="repurchase-kpi-val coral">¥{money(overview.repurchaseProfit)}</div>
          <div className="repurchase-kpi-sub">
            占总毛利 ¥{money(overview.totalProfit)} 的{" "}
            {formatShare(overview.repurchaseProfit, overview.totalProfit)}
          </div>
        </article>
        <article className="repurchase-kpi">
          <div className="repurchase-kpi-label">复购贡献营收</div>
          <div className="repurchase-kpi-val">¥{money(overview.repurchaseRevenue)}</div>
          <div className="repurchase-kpi-sub">
            占总营收的 {formatShare(overview.repurchaseRevenue, overview.totalRevenue)}（共{" "}
            {overview.repurchaseOrders} 单）
          </div>
        </article>
      </section>

      <section className="repurchase-charts">
        <article className="panel repurchase-panel">
          <div className="panel-heading">
            <div>
              <h2>毛利 Top 10 复购客户</h2>
              <p>点击任意客户直达详情</p>
            </div>
          </div>
          {analysis.topProfit.length ? (
            <ol className="repurchase-bars">
              {analysis.topProfit.map((row, index) => (
                <li key={row.customerId || row.name}>
                  <button
                    type="button"
                    className="repurchase-bar-row"
                    onClick={() => openCustomer(row.customerId)}
                    disabled={!row.customerId}
                    aria-label={`${row.name}，累计毛利 ${money(row.profit)} 元，${row.orderCount} 单，查看客户详情与回访日程`}
                  >
                    <span className="repurchase-bar-name">
                      {index + 1}. {row.name}
                    </span>
                    <span className="repurchase-bar-track">
                      <span
                        className={`repurchase-bar-fill ${index === 0 ? "top1" : index < 3 ? "top3" : ""}`}
                        style={{ width: `${Math.max((row.profit / topMax) * 100, row.profit > 0 ? 4 : 0)}%` }}
                      />
                    </span>
                    <span className="repurchase-bar-num">
                      ¥{money(row.profit)} <small>{row.orderCount}单</small>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <Empty title="还没有复购客户">同一客户完成第 2 单后会出现在这里。</Empty>
          )}
        </article>

        <article className="panel repurchase-panel">
          <div className="panel-heading">
            <div>
              <h2>按累计毛利 5 档分层</h2>
              <p>一眼看清复购客户结构</p>
            </div>
          </div>
          <ul className="repurchase-tiers">
            {analysis.tiers.map((tier) => (
              <li key={tier.id} className="repurchase-tier-row">
                <span className="repurchase-tier-label">{tier.label}</span>
                <span className="repurchase-tier-track">
                  <span
                    className={`repurchase-tier-fill ${TIER_FILL[tier.id]}`}
                    style={{
                      width: `${Math.max((Math.abs(tier.profit) / tierMax) * 100, tier.count ? 4 : 0)}%`,
                    }}
                  />
                </span>
                <span className="repurchase-tier-stat">
                  {tier.count}人 · ¥{money(tier.profit)}{" "}
                  <small>{formatShare(tier.profit, overview.repurchaseProfit)}</small>
                </span>
              </li>
            ))}
          </ul>
          <p className="repurchase-insight">
            <strong>关键发现：</strong>
            {analysis.insight}
          </p>
        </article>
      </section>

      <section className="panel repurchase-panel repurchase-table-panel">
        <div className="repurchase-toolbar">
          <div className="repurchase-filters" role="tablist" aria-label="复购筛选">
            {REPURCHASE_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                className={filter === item.id ? "active" : ""}
                onClick={() => setFilter(item.id)}
              >
                {item.id === "activeMonth"
                  ? `本月活跃 · ${counts[item.id]}`
                  : `${item.label} · ${counts[item.id]}`}
              </button>
            ))}
          </div>
          <div className="repurchase-controls">
            <label className="repurchase-search">
              <Search size={15} aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜客户名或产品"
                aria-label="搜客户名或产品"
              />
            </label>
            <label className="repurchase-sort">
              <span>排序</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as RepurchaseSort)}
                aria-label="复购明细排序"
              >
                {REPURCHASE_SORTS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}降序
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {visible.length ? (
          <div className="repurchase-table-wrap">
            <table className="repurchase-table">
              <thead>
                <tr>
                  <th>排名</th>
                  <th>客户</th>
                  <th className="r">订单数</th>
                  <th className="r">复购月数</th>
                  <th>首末下单月份</th>
                  <th className="r">累计营收</th>
                  <th className="r">累计毛利</th>
                  <th>常购产品（前 3）</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row, index) => (
                  <tr key={row.customerId || row.name}>
                    <td>{index + 1}</td>
                    <td>
                      {row.customerId ? (
                        <button
                          type="button"
                          className="repurchase-customer"
                          onClick={() => openCustomer(row.customerId)}
                        >
                          {row.name}
                          <ArrowUpRight size={13} aria-hidden="true" />
                        </button>
                      ) : (
                        row.name
                      )}
                    </td>
                    <td className="r">{row.orderCount} 单</td>
                    <td className="r">{row.monthCount} 个月</td>
                    <td>
                      {row.firstMonth} ~ {row.lastMonth}
                    </td>
                    <td className="r">¥{money(row.revenue)}</td>
                    <td className={`r ${row.highProfit ? "profit-hi" : ""}`}>
                      ¥{money(row.profit)}
                    </td>
                    <td className="prod-col">{formatProductList(row.products)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={query || filter !== "all" ? "没有符合条件的复购客户" : "还没有复购客户"}>
            可切换筛选，或等客户完成第 2 单后再来看。
          </Empty>
        )}

        <div className="repurchase-table-foot">
          <span>
            当前显示 <strong>{summary.customers}</strong> 位复购客户 · 合计{" "}
            <strong>{summary.orders}</strong> 单 · 营收 <strong>¥{money(summary.revenue)}</strong> ·
            毛利 <strong>¥{money(summary.profit)}</strong>
          </span>
          <span>支持按 累计毛利 / 累计营收 / 订单数 / 复购月数 / 最近下单 5 种排序</span>
        </div>
      </section>
    </div>
  );
}
