import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { Api } from "../domain/model";
import type { DecadeSettlement, MonthCompare, Expense, MonthSettlement } from "../domain/expenses";
import { EXPENSE_STATUS_LABEL, PROFIT_SHARE_START_DATE, decadeSplitTitle, formatCnDate, receiptSummary, settlementBookTitle, shareLabel, shiftMonth, usesHalfMonth } from "../domain/expenses";
import { ReceiptLinks } from "./ReceiptLinks";
import { RenewButton } from "./ExpenseRenew";
import type { ExpenseRenew } from "../domain/renew";
import { useEffect, useRef, useState } from "react";
import { money } from "../domain/finance";
import { useTeam } from "../lib/team-ui";
import { ErrorNote, message, useQuery } from "./ui";

const SPLIT_FROM = formatCnDate(PROFIT_SHARE_START_DATE);
import "../expenses.css";
import "../wage-cards.css";

interface SettlementPayload extends MonthSettlement {
  compare: MonthCompare[];
  details: (Expense & { payerName: string })[];
  people: { owner: { uid: string; name: string }; partner: { uid: string; name: string } };
  today: string;
  /** 续费提醒按钮（EXPENSE_RENEW_ENABLED 开时才有） */
  renewEnabled?: boolean;
}

function slashDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function phaseLabel(phase: DecadeSettlement["phase"]) {
  return phase === "closed" ? "已出账" : phase === "current" ? "进行中" : "待出账 · 示意";
}

function yenOrDash(value: number, upcoming: boolean) {
  return upcoming ? "—" : `¥${money(value)}`;
}

function DecadeCard({ row }: { row: DecadeSettlement }) {
  const upcoming = row.phase === "upcoming";
  const hideShares = upcoming;
  const phaseLabel = row.phase === "closed" ? "已出账" : row.phase === "current" ? "进行中" : "待出账 · 示意";
  const n = (v: number) => (upcoming ? "—" : `¥${money(v)}`);
  const share = (v: number) => (hideShares ? "—" : `¥${money(v)}`);
  return (
    <article className={`exp-card ${row.phase === "current" ? "current" : ""}`}>
      <div className="exp-card-head">
        <div>
          <h2>{row.decade.shortLabel}</h2>
          <p className="exp-sub">实际利润</p>
        </div>
        <span className={`exp-phase ${row.phase}`}>{phaseLabel}</span>
      </div>
      <div className={`exp-profit ${hideShares ? "muted" : ""}`}>
        {upcoming ? "尚未有数" : `¥${money(row.profit)}`}
      </div>
      <div className="exp-grid">
        <div>
          <span>销售收入</span>
          <b>{n(row.revenue)}</b>
        </div>
        <div>
          <span>进货成本</span>
          <b>{n(row.cost)}</b>
          {!upcoming && <small>来自销售记录</small>}
        </div>
        <div>
          <span>报销成本</span>
          <b>{n(row.expense)}</b>
        </div>
        <div>
          <span>总成本</span>
          <b>{n(row.totalCost)}</b>
        </div>
      </div>
      <hr className="exp-hr" />
      <div className="exp-kv">
        <div className="exp-row"><span>{decadeSplitTitle(row)}</span><span /></div>
        <div className="exp-row"><span>{row.owner.name} {shareLabel(row.owner.share)}</span><b>{share(row.owner.amount)}</b></div>
        <div className="exp-row"><span>{row.partner.name} {shareLabel(row.partner.share)}</span><b>{share(row.partner.amount)}</b></div>
      </div>
      {upcoming && <div className="exp-hint upcoming">本段未出账</div>}
    </article>
  );
}

/** 报销状态选项：审批通过后才能在「未报销 / 已报销」之间切换（未报销 = 原「待报销」） */
const REIMBURSE_OPTIONS = [
  { value: "pending_reimburse", label: "未报销" },
  { value: "reimbursed", label: "已报销" },
] as const;

function counted(row: Expense) {
  return row.status === "pending_reimburse" || row.status === "reimbursed";
}

function DeleteConfirm({
  row,
  busy,
  error,
  onCancel,
  onDelete,
}: {
  row: Expense;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    const before = document.activeElement as HTMLElement | null;
    d?.showModal();
    return () => {
      d?.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="exp-confirm-dialog"
      aria-labelledby="exp-delete-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) onCancel();
      }}
    >
      <h2 id="exp-delete-title">删除这笔报销？</h2>
      <p className="exp-confirm-sum">
        {row.categoryName} · ¥{money(row.amount)} · {slashDate(row.date)}
      </p>
      <p>
        删除后，这笔不再计入应得工资，
        <br />
        列表里也不再显示。
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="exp-confirm-actions">
        <button type="button" className="exp-confirm-cancel" onClick={onCancel} disabled={busy}>
          取消
        </button>
        <button type="button" className="exp-confirm-delete" onClick={onDelete} disabled={busy}>
          {busy ? "正在删除…" : "删除"}
        </button>
      </div>
    </dialog>
  );
}

function StatusCell({
  row,
  admin,
  busy,
  onPick,
}: {
  row: Expense;
  admin: boolean;
  busy: boolean;
  onPick: (row: Expense, status: "pending_reimburse" | "reimbursed") => void;
}) {
  const approved = row.status === "pending_reimburse" || row.status === "reimbursed";
  if (!approved) return <span className={`exp-status ${row.status}`}>{EXPENSE_STATUS_LABEL[row.status]}</span>;
  const label = row.status === "reimbursed" ? "已报销" : "未报销";
  if (!admin) return <span className={`exp-reimb ${row.status}`}>{label}</span>;
  return (
    <select
      className={`exp-reimb ${row.status}`}
      aria-label={`报销状态：${label}`}
      value={row.status}
      disabled={busy}
      onChange={(e) => onPick(row, e.target.value as "pending_reimburse" | "reimbursed")}
    >
      {REIMBURSE_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function ExpensesPage({
  api,
  version,
  month,
  onMonth,
  onNew,
  onPending,
  onEdit,
  onChanged,
}: {
  api: Api;
  version: number;
  month: string;
  onMonth: (month: string) => void;
  onNew: () => void;
  onPending: () => void;
  /** 打开已计入报销的修改页（仅管理员按钮会调用） */
  onEdit: (id: string) => void;
  /** 改完报销状态或删除后刷新（App 里会提示并重读） */
  onChanged?: (text: string) => void;
}) {
  const { me } = useTeam();
  const admin = me.role === "admin";
  const { data, error, loading } = useQuery<SettlementPayload>(
    api,
    "expenses.settlement",
    { month },
    version,
  );
  // 刚设好的续费提醒：先在本页显示，不必整页重读
  const [renewed, setRenewed] = useState<Record<string, ExpenseRenew>>({});
  // 报销状态：改完先在本页显示，保存失败退回原状态
  const [statusOf, setStatusOf] = useState<Record<string, { status: Expense["status"]; revision: number }>>({});
  const [savingId, setSavingId] = useState("");
  const [statusErr, setStatusErr] = useState("");
  const [confirm, setConfirm] = useState<Expense | null>(null);
  const [deleteErr, setDeleteErr] = useState("");
  const [deleting, setDeleting] = useState(false);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data || loading) return <p className="subtle">正在打开报销记账…</p>;
  const [y, m] = month.split("-");
  const booked = data.details.filter((d) => d.status === "pending_reimburse" || d.status === "reimbursed");
  const pending = data.details.filter((d) => d.status === "pending_confirm");
  const renewOn = !!data.renewEnabled;
  const rows = data.details.map((r) => (statusOf[r.id] && statusOf[r.id].revision >= r.revision ? { ...r, ...statusOf[r.id] } : r));
  const pickStatus = async (row: Expense, status: "pending_reimburse" | "reimbursed") => {
    if (row.status === status) return;
    setStatusErr("");
    setSavingId(row.id);
    try {
      const saved = await api.call<Expense>("expenses.update", {
        id: row.id,
        requestId: crypto.randomUUID(),
        revision: row.revision,
        expense: { status },
      });
      setStatusOf((m) => ({ ...m, [row.id]: { status: saved.status, revision: saved.revision } }));
      onChanged?.(status === "reimbursed" ? "已标为已报销" : "已标为未报销");
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingId("");
    }
  };
  const statusCell = (row: Expense) => (
    <StatusCell row={row} admin={admin} busy={savingId === row.id} onPick={pickStatus} />
  );
  const manageCell = (row: Expense) => {
    if (!admin || !counted(row)) return null;
    const busy = savingId === row.id || deleting;
    return (
      <span className="exp-ops">
        <button type="button" className="exp-act" disabled={busy} onClick={() => onEdit(row.id)}>
          修改
        </button>
        <button
          type="button"
          className="exp-act danger"
          disabled={busy}
          onClick={() => {
            setDeleteErr("");
            setConfirm(row);
          }}
        >
          删除
        </button>
      </span>
    );
  };
  const remove = async (row: Expense) => {
    if (deleting) return;
    setDeleteErr("");
    setDeleting(true);
    try {
      await api.call("expenses.delete", {
        id: row.id,
        requestId: crypto.randomUUID(),
        revision: row.revision,
      });
      setConfirm(null);
      onChanged?.("已删除，这笔不再计入应得工资");
    } catch (e) {
      setDeleteErr(message(e));
    } finally {
      setDeleting(false);
    }
  };
  const renewCell = (row: Expense) => (
    <RenewButton
      api={api}
      row={row}
      renew={renewed[row.id] ?? row.renew}
      admin={admin}
      onDone={(r) => setRenewed((m) => ({ ...m, [row.id]: r }))}
    />
  );
  return (
    <div className="exp-page">
      <div className="exp-heading">
        <div>
          <h1>报销记账</h1>
          <p className="exp-lead-full">
            {settlementBookTitle(month)}与报销明细都在这里。实际利润 = 销售收入（来自销售记录，不必在此重复记）− 进货成本 − 报销成本。{SPLIT_FROM}起分账按{data.people.owner.name} 60%、{data.people.partner.name} 40%；之前的利润全归{data.people.owner.name}，{data.people.partner.name}为 0。示例按销售收入记在{data.people.owner.name}处结算。
          </p>
          <p className="exp-lead-short">{settlementBookTitle(month)}。{SPLIT_FROM}起按{data.people.owner.name} 60%、{data.people.partner.name} 40% 分；之前{data.people.partner.name}为 0。</p>
        </div>
        <div className="exp-heading-actions">
          <div className="exp-month-nav" aria-label="切换月份">
            <button type="button" aria-label="上个月" onClick={() => onMonth(shiftMonth(month, -1))}>
              <ChevronLeft size={16} />
            </button>
            <strong>{y} 年 {Number(m)} 月</strong>
            <button type="button" aria-label="下个月" onClick={() => onMonth(shiftMonth(month, 1))}>
              <ChevronRight size={16} />
            </button>
          </div>
          <button type="button" className="exp-cta" onClick={onNew}>
            <Plus size={16} />
            记一笔报销
          </button>
        </div>
      </div>
      <section className="exp-overview" aria-label={usesHalfMonth(month) ? "本月两段全貌" : "本月三段全貌"}>
        {data.decades.map((row) => {
          const upcoming = row.phase === "upcoming";
          const hideShares = upcoming;
          return (
            <article className={`exp-overview-row ${row.phase}`} key={row.decade.from}>
              <header>
                <h3>{row.decade.label}</h3>
                <span className={`exp-phase ${row.phase}`}>{phaseLabel(row.phase)}</span>
                <b className={hideShares ? "muted" : ""}>{hideShares ? "—" : `¥${money(row.profit)}`}</b>
              </header>
              <p>
                <span>{row.owner.name} {shareLabel(row.owner.share)} {yenOrDash(row.owner.amount, upcoming)}</span>
                <span>{row.partner.name} {shareLabel(row.partner.share)} {yenOrDash(row.partner.amount, upcoming)}</span>
              </p>
            </article>
          );
        })}
      </section>
      <p className="exp-details-jump">下滑查看各段明细与报销清单</p>
      <div className={`exp-decades${usesHalfMonth(month) ? " halves" : ""}`}>
        {data.decades.map((row) => (
          <DecadeCard key={row.decade.from} row={row} />
        ))}
      </div>
      <div className={`exp-lower exp-lower-single ${renewOn ? "renew-on" : ""}`}>
        <section className="exp-panel">
          <div className="exp-table-head">
            <div>
              <h2>本月报销明细</h2>
              <p className="exp-lead">
                已审批 {booked.length} 笔，合计 ¥{money(booked.reduce((n, r) => n + r.amount, 0))}（计入应得工资）。
                {pending.length > 0 ? `待确认 ${pending.length} 笔尚未审批，不计入合账和工资。` : ""}
                {admin && booked.length > 0 ? "报销状态可直接点选：未报销 / 已报销，改完自动保存。" : ""}
              </p>
            </div>
            {admin && pending.length > 0 && (
              <button type="button" className="exp-pending-tag" onClick={onPending}>
                待你确认 {pending.length} 笔
              </button>
            )}
          </div>
          {statusErr && <ErrorNote>{statusErr}</ErrorNote>}
          {data.details.length === 0 ? (
            <p className="subtle">这个月还没有报销记录。</p>
          ) : (
            <>
            <table className="exp-table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>分类</th>
                  <th>谁出</th>
                  <th className="num">金额</th>
                  <th>凭证</th>
                  <th>状态</th>
                  {renewOn && <th>续费</th>}
                  {admin && <th>操作</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{slashDate(row.date)}</td>
                    <td>{row.categoryName}</td>
                    <td>{row.payerName}</td>
                    <td className="num">¥{money(row.amount)}</td>
                    <td>
                      {receiptSummary(row)}
                      {row.receipts?.length ? <ReceiptLinks api={api} id={row.id} /> : null}
                    </td>
                    <td>{statusCell(row)}</td>
                    {renewOn && <td className="exp-renew-cell">{renewCell(row)}</td>}
                    {admin && <td>{manageCell(row)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="exp-detail-cards">
              {rows.map((row) => (
                <li key={row.id} className="exp-detail-card">
                  <div className="exp-detail-top">
                    <strong>{row.categoryName}</strong>
                    <b>¥{money(row.amount)}</b>
                  </div>
                  <div className="exp-detail-meta">
                    <span>{slashDate(row.date)}</span>
                    <span>{row.payerName}</span>
                    <span>{receiptSummary(row)}</span>
                    {row.receipts?.length ? <ReceiptLinks api={api} id={row.id} /> : null}
                    {statusCell(row)}
                    {manageCell(row)}
                  </div>
                  {row.note ? <p className="exp-detail-note">{row.note}</p> : null}
                  {renewOn && <div className="exp-detail-renew">{renewCell(row)}</div>}
                </li>
              ))}
            </ul>
            </>
          )}
        </section>
      </div>
      {confirm && (
        <DeleteConfirm
          row={confirm}
          busy={deleting}
          error={deleteErr}
          onCancel={() => {
            if (!deleting) setConfirm(null);
          }}
          onDelete={() => void remove(confirm)}
        />
      )}
    </div>
  );
}
