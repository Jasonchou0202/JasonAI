// 记一笔报销：日期、金额（整元）、分类（可新增）、谁出的钱、凭证（拍照/聊天文件，经云函数中转 ≤4MB）、备注、状态（管理员）
// 草稿（不含凭证文件）存在本机缓存，提交成功后清掉；成员提交后是「待确认」，由管理员确认入账。
const ui = require("../lib/ui");
const b2 = require("../lib/b2");
const draft = require("../../utils/draft");
const DRAFT = "b2-expense-draft";
Page({
  data: {
    loading: true, error: "", busy: false, admin: false, progress: "", editing: false,
    date: "", amount: "", categories: [], categoryIndex: -1, payers: [], payerIndex: 0,
    hasInvoice: false, note: "", status: "pending_reimburse", receiptsOn: false,
    files: [], kinds: [], kindIndex: 0, adding: false, newCat: "", minDate: "", today: "",
  },
  onLoad(q) {
    const today = b2.today();
    this.requestId = b2.requestId();
    this.editId = q && q.id ? String(q.id) : "";
    this.originalAmount = undefined;
    this.prevReceipts = [];
    const kinds = b2.RECEIPT_KINDS.map((k) => ({ id: k, label: b2.RECEIPT_KIND_LABEL[k] }));
    const editing = !!this.editId;
    if (editing) wx.setNavigationBarTitle({ title: "修改这笔报销" });
    const draftData = editing ? {} : draft.read(DRAFT) || {};
    this.setData({
      editing, today, minDate: b2.EXPENSE_START_DATE, kinds,
      date: draftData.date && draftData.date >= b2.EXPENSE_START_DATE ? draftData.date : today < b2.EXPENSE_START_DATE ? b2.EXPENSE_START_DATE : today,
      amount: draftData.amount || "", note: draftData.note || "", hasInvoice: !!draftData.hasInvoice,
    });
    this.draftCategory = draftData.categoryId || "";
    const jobs = [ui.me(), ui.call("expenses.meta")];
    if (editing) jobs.push(ui.call("expenses.get", { id: this.editId }));
    Promise.all(jobs)
      .then(([me, meta, row]) => {
        let categories = b2.selectableCategories(meta.categories);
        const payers = [meta.owner, meta.partner];
        let categoryId = this.draftCategory;
        let payerIndex = me.uid && me.uid === meta.partner.uid ? 1 : 0;
        const patch = { loading: false, admin: me.admin, receiptsOn: !!meta.receiptsEnabled, payers };
        if (row) {
          if (row.deletedAt) throw new Error("记录不存在");
          this.revision = row.revision;
          this.originalAmount = row.amount;
          this.prevReceipts = row.receipts || [];
          this.prevHasInvoice = !!row.hasInvoice;
          if (!categories.some((c) => c.id === row.categoryId)) categories = categories.concat([{ id: row.categoryId, name: row.categoryName }]);
          categoryId = row.categoryId;
          const found = payers.findIndex((p) => p.uid === row.paidBy);
          if (found >= 0) payerIndex = found;
          Object.assign(patch, {
            date: row.date < b2.EXPENSE_START_DATE ? b2.EXPENSE_START_DATE : row.date,
            amount: b2.moneyInput(row.amount),
            note: row.note || "",
            hasInvoice: !!row.hasInvoice,
            status: row.status === "reimbursed" ? "reimbursed" : "pending_reimburse",
          });
        }
        patch.categories = categories;
        patch.categoryIndex = categories.findIndex((c) => c.id === categoryId);
        patch.payerIndex = payerIndex;
        this.setData(patch);
      })
      .catch((e) => this.setData({ loading: false, error: e.message }));
  },
  onShow: ui.privacyShow,
  onHide() {
    ui.privacyHide();
    this.saveDraft();
  },
  onUnload() {
    this.saveDraft();
  },
  saveDraft() {
    if (this.saved || this.editId) return;
    const d = this.data;
    const cat = d.categories[d.categoryIndex];
    draft.write(DRAFT, { date: d.date, amount: d.amount, note: d.note, hasInvoice: d.hasInvoice, categoryId: cat ? cat.id : "" });
  },
  onDate(e) { this.setData({ date: e.detail.value }); },
  onAmount(e) { this.setData({ amount: e.detail.value }); },
  onNote(e) { this.setData({ note: e.detail.value }); },
  onCategory(e) { this.setData({ categoryIndex: Number(e.currentTarget.dataset.i) }); },
  onPayer(e) { this.setData({ payerIndex: Number(e.currentTarget.dataset.i) }); },
  onInvoice(e) { this.setData({ hasInvoice: !!e.detail.value }); },
  onStatus(e) { this.setData({ status: e.currentTarget.dataset.s }); },
  onKind(e) { this.setData({ kindIndex: Number(e.currentTarget.dataset.i) }); },
  toggleAdd() { this.setData({ adding: !this.data.adding, newCat: "" }); },
  onNewCat(e) { this.setData({ newCat: e.detail.value }); },
  addCategory() {
    const name = this.data.newCat.trim();
    if (!name) return;
    ui.run(this, () => ui.call("expenses.categories.create", { name, requestId: b2.requestId() })).then((row) => {
      if (!row) return;
      const categories = [...this.data.categories.filter((c) => c.id !== row.id), row];
      this.setData({ categories, categoryIndex: categories.length - 1, adding: false, newCat: "" });
    });
  },
  pick(list) {
    const kind = this.data.kinds[this.data.kindIndex].id;
    const files = this.data.files.slice();
    const problems = [];
    for (const f of list) {
      if (files.length >= b2.RECEIPT_MAX_FILES) {
        problems.push(`一笔最多 ${b2.RECEIPT_MAX_FILES} 个凭证`);
        break;
      }
      const r = b2.receiptEntry(f, kind);
      if (r.error) problems.push(r.error);
      else files.push({ key: b2.requestId(), path: f.path, name: f.name, size: f.size, sizeText: b2.sizeLabel(f.size), kind, kindLabel: b2.RECEIPT_KIND_LABEL[kind], image: /^image\//.test(r.type) });
    }
    this.setData({ files, error: problems.join("；") });
  },
  photo() {
    ui.choosePhotos(b2.RECEIPT_MAX_FILES - this.data.files.length).then((l) => this.pick(l)).catch((e) => this.setData({ error: e.message }));
  },
  chatFile() {
    ui.chooseFiles(b2.RECEIPT_MAX_FILES - this.data.files.length, ["pdf", "jpg", "jpeg", "png", "webp", "heic", "heif"])
      .then((l) => this.pick(l))
      .catch((e) => this.setData({ error: e.message }));
  },
  removeFile(e) {
    const key = e.currentTarget.dataset.key;
    const f = this.data.files.find((x) => x.key === key);
    if (f && f.uploaded) ui.call("expenses.receipts.discard", { fileIDs: [f.uploaded.fileID] }).catch(() => undefined);
    this.setData({ files: this.data.files.filter((x) => x.key !== key) });
  },
  save() {
    if (this.data.loading) return;
    const d = this.data;
    const cat = d.categories[d.categoryIndex];
    let amount;
    try {
      amount = b2.parseYuan(d.amount, this.originalAmount);
      if (amount <= 0) throw new Error("金额要大于 0");
    } catch (e) {
      return this.setData({ error: e.message });
    }
    if (!cat) return this.setData({ error: "请选一个分类" });
    ui.run(this, () => {
      const todo = d.files.filter((f) => !f.uploaded);
      let chain = Promise.resolve();
      todo.forEach((f, i) => {
        chain = chain.then(() => {
          this.setData({ progress: `正在上传凭证 ${i + 1}/${todo.length}…` });
          return ui.upload(f, "expenses.receipts.upload").then((r) => {
            f.uploaded = r;
          });
        });
      });
      return chain.then(() => {
        this.setData({ progress: "正在保存…" });
        const uploaded = d.files.map((f) => ({ fileID: f.uploaded.fileID, name: f.name.slice(0, 120), type: f.uploaded.type, size: f.uploaded.size, kind: f.kind }));
        const kept = this.prevReceipts || [];
        const receipts = kept.concat(uploaded);
        const expense = {
          date: d.date,
          amount,
          categoryId: cat.id,
          categoryName: cat.name,
          paidBy: d.payers[d.payerIndex].uid,
          hasInvoice: d.receiptsOn ? b2.deriveHasInvoice(receipts, this.prevHasInvoice || false) : d.hasInvoice,
          ...(receipts.length && (uploaded.length || !this.editId) ? { receipts } : {}),
          note: d.note,
          status: d.admin ? d.status : "pending_confirm",
        };
        if (this.editId) {
          return ui.call("expenses.update", { id: this.editId, requestId: this.requestId, revision: this.revision, expense });
        }
        return ui.call("expenses.create", { requestId: this.requestId, expense });
      });
    }, this.editId ? "已保存" : d.admin ? "已记下" : "已提交").then((r) => {
      this.setData({ progress: "" });
      if (!r) return;
      this.saved = true;
      if (!this.editId) draft.remove(DRAFT);
      setTimeout(() => wx.navigateBack(), 600);
    });
  },
});
