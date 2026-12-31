// 报销记账：按所选月份显示十天或半月合账、本月报销明细（管理员可点选 未报销 / 已报销）、凭证查看、续费提醒
const ui = require("../lib/ui");
const b2 = require("../lib/b2");
Page({
  data: { loading: true, error: "", month: "", v: null, admin: false, busy: false, confirm: null },
  onLoad(q) {
    this.setData({ month: (q && /^\d{4}-\d{2}$/.test(q.month || "") && q.month) || b2.today().slice(0, 7) });
  },
  onShow() {
    ui.privacyShow();
    this.load();
  },
  onHide: ui.privacyHide,
  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh());
  },
  load() {
    return ui
      .me()
      .then((me) =>
        ui.call("expenses.settlement", { month: this.data.month }).then((data) => {
          this.raw = data;
          this.setData({ loading: false, error: "", admin: me.admin, v: b2.expensesView(data, me.admin, this.data.month) });
        }),
      )
      .catch((e) => this.setData({ loading: false, error: e.message }));
  },
  /** 报销状态：审批通过后在 未报销（红）/ 已报销（绿）间切换，选完马上保存 */
  pickStatus(e) {
    const row = this.data.v && this.data.v.details.find((d) => d.id === e.currentTarget.dataset.id);
    if (!row || !row.statusEditable || this.data.busy) return;
    const choices = b2.REIMBURSE_CHOICES;
    wx.showActionSheet({
      itemList: choices.map((c) => c.label),
      itemColor: "#2B211C",
      success: (r) => {
        const next = choices[r.tapIndex];
        if (!next || next.status === row.status) return;
        ui.run(
          this,
          () => ui.call("expenses.update", { id: row.id, requestId: b2.requestId(), revision: row.revision, expense: { status: next.status } }),
          next.status === "reimbursed" ? "已标为已报销" : "已标为未报销",
        ).then((ok) => ok && this.load());
      },
    });
  },
  prev() {
    this.setData({ month: b2.shiftMonth(this.data.month, -1), loading: true }, () => this.load());
  },
  next() {
    this.setData({ month: b2.shiftMonth(this.data.month, 1), loading: true }, () => this.load());
  },
  add() {
    wx.navigateTo({ url: "/pkg2/expenses/form" });
  },
  /** 已计入应得工资的报销：打开预填好的修改页 */
  edit(e) {
    const id = e.currentTarget.dataset.id;
    if (!id || !this.data.admin) return;
    wx.navigateTo({ url: "/pkg2/expenses/form?id=" + id });
  },
  askDelete(e) {
    const row = this.data.v && this.data.v.details.find((d) => d.id === e.currentTarget.dataset.id);
    if (!row || !row.canManage || this.data.busy) return;
    this.setData({ confirm: row, error: "" });
  },
  cancelDelete() {
    if (this.data.busy) return;
    this.setData({ confirm: null, error: "" });
  },
  doDelete() {
    const row = this.data.confirm;
    if (!row || this.data.busy) return;
    ui.run(
      this,
      () => ui.call("expenses.delete", { id: row.id, requestId: b2.requestId(), revision: row.revision }),
      "已删除",
    ).then((ok) => {
      if (!ok) return;
      this.setData({ confirm: null });
      this.load();
    });
  },
  pending() {
    wx.navigateTo({ url: "/pkg2/expenses/pending" });
  },
  categories() {
    wx.navigateTo({ url: "/pkg2/expenses/categories" });
  },
  receipts(e) {
    const { id, n } = e.currentTarget.dataset;
    const open = (index) =>
      ui.run(this, () => ui.openAttachment("expenses.receipts.urls", id, index));
    if (Number(n) <= 1) return open(0);
    wx.showActionSheet({
      itemList: Array.from({ length: Number(n) }, (_, i) => `凭证 ${i + 1}`),
      success: (r) => open(r.tapIndex),
    });
  },
  renew(e) {
    const row = this.data.v.details.find((d) => d.id === e.currentTarget.dataset.id);
    if (!row) return;
    wx.showModal({
      title: "续费提醒",
      content: `${row.renewWhen} 提醒续费，日程名可改：`,
      editable: true,
      placeholderText: row.category,
      confirmText: "设提醒",
      confirmColor: "#B4532F",
      success: (r) => {
        if (!r.confirm) return;
        const name = b2.renewName(r.content || row.category, row.category);
        ui.run(this, () => ui.call("expenses.renew", { id: row.id, name }), "已设提醒").then((ok) => ok && this.load());
      },
    });
  },
});
