import { useEffect, useState } from "react";
import type { Api } from "../domain/model";
import { PROFIT_SHARE_START_DATE, currentWageTitle, formatCnDate, monthWageSumText, shareLabel, yearWageSumText, type PersonWage, type WageBoard } from "../domain/expenses";
import { money } from "../domain/finance";
import "../wage-cards.css";

/** 看板工资卡数据（expenses.shares 里的 wages；云函数还是旧版时没有这个字段，返回 null） */
export function useWageBoard(api: Api, version: number, enabled: boolean): WageBoard | null {
  const [board, setBoard] = useState<WageBoard | null>(null);
  useEffect(() => {
    if (!enabled) {
      setBoard(null);
      return;
    }
    let current = true;
    api
      .call<{ wages?: WageBoard }>("expenses.shares", {})
      .then((r) => current && setBoard(r?.wages ?? null))
      .catch(() => current && setBoard(null));
    return () => {
      current = false;
    };
  }, [api, version, enabled]);
  return board;
}

export const yen = (cents: number) => `${cents < 0 ? "−" : ""}¥${money(Math.abs(cents))}`;

export function decadeRange(board: Pick<WageBoard, "decade">) {
  const { from, to } = board.decade;
  return `${Number(from.slice(5, 7))}/${Number(from.slice(8))}–${Number(to.slice(8))}`;
}

/** 补发款：正数需补发，负数需退回，0 已结清 */
export function dueText(cents: number): { value: string; tag: string } {
  if (cents > 0) return { value: yen(cents), tag: "需补发" };
  if (cents < 0) return { value: yen(cents), tag: "需退回" };
  return { value: "¥0", tag: "已结清" };
}

type Pick2 = (p: PersonWage) => { value: string; tag?: string };

const CARDS: { key: string; title: string | ((b: WageBoard) => string); color: string; desc: (b: WageBoard) => string; pick: Pick2 }[] = [
  {
    key: "wage",
    title: (b) => currentWageTitle(b.decade.month),
    color: "var(--wage-red)",
    desc: (b) => `${decadeRange(b)} · 利润四六分成 + 本人已审批报销`,
    pick: (p) => ({ value: yen(p.wage) }),
  },
  {
    key: "balance",
    title: "每人结余",
    color: "var(--wage-green)",
    desc: (b) => `${decadeRange(b)} · 本人收款 − 本人进货成本`,
    pick: (p) => ({ value: yen(p.balance) }),
  },
  {
    key: "due",
    title: "本阶段需补发款",
    color: "var(--wage-blue)",
    desc: () => "应得工资 − 结余；负数＝需退回",
    pick: (p) => dueText(p.due),
  },
  {
    key: "month",
    title: "本月累计所得工资",
    color: "var(--wage-purple)",
    desc: (b) => monthWageSumText(b.decade.month),
    pick: (p) => ({ value: yen(p.month) }),
  },
  {
    key: "year",
    title: "本年度累计所得工资",
    color: "var(--wage-black)",
    desc: (b) => yearWageSumText(b.yearFrom, b.decade.month),
    pick: (p) => ({ value: yen(p.year) }),
  },
];

/** 首屏下方：两人本阶段应得工资（最醒目） */
export function WageHighlights({ board }: { board: WageBoard }) {
  return (
    <div className="wage-hl" aria-label="本阶段每人应得工资">
      {[board.owner, board.partner].map((p) => (
        <div key={p.uid}>
          <span>{p.name} · 本阶段应得工资</span>
          <b>{yen(p.wage)}</b>
        </div>
      ))}
    </div>
  );
}

export function WageCards({ board, onOpen }: { board: WageBoard; onOpen?: () => void }) {
  const people = [board.owner, board.partner];
  return (
    <section className="exp-shares wage-board" aria-label="本阶段工资结算">
      <div className="wage-head">
        <h2>本阶段工资结算 · {board.decade.label}</h2>
        <p>
          {board.owner.share < 0
            ? `${formatCnDate(PROFIT_SHARE_START_DATE)}前后分开计算`
            : `${board.owner.name} ${shareLabel(board.owner.share)} · ${board.partner.name} ${shareLabel(board.partner.share)}`}
          {" · 报销只算管理员审批通过的"}
          {onOpen && (
            <button type="button" className="wage-link" onClick={onOpen}>
              查看报销记账 →
            </button>
          )}
        </p>
      </div>
      <div className="wage-grid">
        {CARDS.map((c) => (
          <article className={`wage-card wage-${c.key}`} key={c.key} style={{ ["--c" as string]: c.color }}>
            <h3>{typeof c.title === "function" ? c.title(board) : c.title}</h3>
            <p>{c.desc(board)}</p>
            <div className="wage-rows">
              {people.map((p) => {
                const v = c.pick(p);
                return (
                  <div className="wage-row" key={p.uid}>
                    <span>
                      <i />
                      {p.name}
                    </span>
                    <b>
                      {v.value}
                      {v.tag && <em>{v.tag}</em>}
                    </b>
                  </div>
                );
              })}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
