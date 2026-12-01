'use strict';
// 全アカウントの接続をまとめて管理する（Electron に依存しない）
const EventEmitter = require('events');
const crypto = require('crypto');
const { ImapFlow } = require('imapflow');
const { AccountConnection, INBOX, friendlyError } = require('./account');
const { sendMail, verifySmtp } = require('./send');
const { detectServer } = require('./detect');

class MailManager extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.conns = new Map();
  }

  conn(id) {
    const c = this.conns.get(id);
    if (!c) throw new Error('アカウントが見つかりません');
    return c;
  }

  startAll() {
    for (const a of this.store.listAccounts()) this.startAccount(a.id);
  }

  startAccount(id) {
    const acc = this.store.getAccountWithPassword(id);
    if (!acc) return;
    const old = this.conns.get(id);
    if (old) old.stop().catch(() => {});
    const c = new AccountConnection(acc, { store: this.store, getRules: () => this.store.listRules() });
    for (const ev of ['status', 'new', 'mailbox', 'mailboxes']) c.on(ev, data => this.emit(ev, data));
    this.conns.set(id, c);
    // 設定ファイルから読み込んだ直後など、パスワード未入力のアカウントは接続しない
    if (!acc.password) { c.setState('needs-password'); return; }
    c.start();
  }

  async stopAll() {
    await Promise.all([...this.conns.values()].map(c => c.stop().catch(() => {})));
  }

  async reconnectAll() {
    for (const c of this.conns.values()) c.restart().catch(() => {});
  }

  statuses() {
    return [...this.conns.values()].map(c => c.status());
  }

  async refreshAll() {
    await Promise.all([...this.conns.values()].map(c => c.refresh().catch(() => {})));
    return this.statuses();
  }

  // ---- アカウント登録 ----
  detect(email) { return detectServer(email); }

  async testAccount(acc) {
    const client = new ImapFlow({
      host: acc.imap.host, port: acc.imap.port, secure: acc.imap.secure !== false,
      auth: { user: acc.username || acc.email, pass: acc.password }, logger: false
    });
    client.on('error', () => {});
    try {
      await client.connect();
      await client.logout();
    } catch (e) {
      try { client.close(); } catch (e2) { /* noop */ }
      throw new Error('受信サーバー：' + friendlyError(e));
    }
    try { await verifySmtp(acc); } catch (e) { throw new Error('送信サーバー：' + friendlyError(e)); }
    return true;
  }

  async saveAccount(input) {
    const isNew = !input.id;
    const acc = { ...input, id: input.id || crypto.randomUUID() };
    if (isNew || input.password) {
      const full = { ...(this.store.getAccountWithPassword(acc.id) || {}), ...acc };
      await this.testAccount(full);
    }
    const saved = this.store.upsertAccount(acc);
    this.startAccount(acc.id);
    return saved;
  }

  async removeAccount(id) {
    const c = this.conns.get(id);
    if (c) { await c.stop().catch(() => {}); this.conns.delete(id); }
    this.store.removeAccount(id);
  }

  // ---- メール ----
  async listMessages(accountId, mailbox, { fresh } = {}) {
    const c = this.conn(accountId);
    if (!fresh) {
      const cached = c.cached(mailbox);
      if (cached.length) {
        // 先にキャッシュを返し、裏で最新化して 'mailbox' イベントで差し替える
        c.syncMailbox(mailbox).then(list => this.emit('mailbox', { accountId, mailbox, messages: list })).catch(() => {});
        return cached;
      }
    }
    return c.syncMailbox(mailbox);
  }

  unifiedInbox() {
    const all = [];
    for (const c of this.conns.values()) all.push(...c.cached(INBOX));
    return all.sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 300);
  }

  async send(accountId, draft) {
    const acc = this.store.getAccountWithPassword(accountId);
    const raw = await sendMail(acc, draft);
    if (draft.inReplyToUid && draft.inReplyToMailbox) {
      this.conn(accountId).withMailbox(draft.inReplyToMailbox, c => c.messageFlagsAdd(String(draft.inReplyToUid), ['\\Answered'], { uid: true })).catch(() => {});
    }
    this.conn(accountId).appendSent(raw).catch(() => {});
    return true;
  }

  prefetch(accountId, mailbox, uids) {
    const c = this.conns.get(accountId);
    if (c) c.prefetch(mailbox, uids);
  }

  targets(accountId) {
    return accountId === 'all' ? [...this.conns.values()] : [this.conn(accountId)];
  }

  async markAllRead(accountId, mailbox) {
    let n = 0;
    for (const c of this.targets(accountId)) {
      if (mailbox !== INBOX && !c.mailboxes.some(m => m.path === mailbox)) continue;
      n += await c.markAllRead(mailbox);
    }
    return n;
  }

  /**
   * mode = 'folder' : フォルダと、そこへ振り分けるルールを削除（中のメールは受信トレイへ戻す）
   * mode = 'mails'  : フォルダの中のメールだけゴミ箱へ（フォルダとルールは残す）
   */
  async deleteFolder(accountId, mailbox, mode) {
    let n = 0;
    const errors = [];
    for (const c of this.targets(accountId)) {
      if (!c.mailboxes.some(m => m.path === mailbox)) continue;
      try { n += mode === 'mails' ? await c.emptyFolder(mailbox) : await c.deleteFolder(mailbox); } catch (e) { errors.push(e.message); }
    }
    if (errors.length) throw new Error(errors[0]);
    if (mode === 'folder') {
      const affected = this.store.listRules().filter(r => r.folder === mailbox && (accountId === 'all' || !r.accountIds.length || r.accountIds.includes(accountId)));
      for (const r of affected) {
        if (accountId === 'all' || !r.accountIds.length || (r.accountIds.length === 1 && r.accountIds[0] === accountId)) this.store.removeRule(r.id);
        else this.store.upsertRule({ ...r, accountIds: r.accountIds.filter(x => x !== accountId) });
      }
    }
    return n;
  }

  /** フォルダを別の親の下へ（parent=null で最上位へ）。振り分けルールの移動先も書き換える */
  async moveFolder(accountId, path, parent) {
    const done = [];
    const errors = [];
    for (const c of this.targets(accountId)) {
      if (!c.mailboxes.some(m => m.path === path)) continue;
      if (parent && !c.mailboxes.some(m => m.path === parent)) continue;
      const mb = c.mailboxes.find(m => m.path === path);
      const d = mb.delimiter || '/';
      if (parent && (parent === path || parent.startsWith(path + d))) { errors.push('フォルダを自分の中には移動できません'); continue; }
      const to = c.pathUnder(path, parent);
      if (to === path) continue;
      try {
        // 移動先に同じ名前のフォルダがあれば、メール・子フォルダ・ルールを統合する
        if (c.mailboxes.some(m => m.path === to)) {
          const n = await c.mergeFolder(path, to);
          done.push({ from: path, to, d, merged: true, count: n });
        } else {
          await c.renameFolder(path, to);
          done.push({ from: path, to, d, merged: false, count: 0 });
        }
      } catch (e) { errors.push(e.message); }
    }
    if (done.length === 0 && errors.length) throw new Error(errors[0]);
    const first = done[0];
    if (first) {
      const { from, to, d } = first;
      for (const r of this.store.listRules()) {
        if (r.folder === from) this.store.upsertRule({ ...r, folder: to });
        else if (r.folder.startsWith(from + d)) this.store.upsertRule({ ...r, folder: to + r.folder.slice(from.length) });
      }
      this.dedupeRules();
    }
    return { from: first && first.from, to: first && first.to, merged: done.some(x => x.merged), count: done.reduce((n, x) => n + x.count, 0) };
  }

  /** フォルダ名だけを変える（同じ階層のまま）。振り分けルールの移動先も書き換える */
  async renameFolder(accountId, path, name) {
    const leaf = String(name || '').trim();
    if (!leaf) throw new Error('フォルダ名を入力してください');
    let first = null;
    const errors = [];
    for (const c of this.targets(accountId)) {
      const mb = c.mailboxes.find(m => m.path === path);
      if (!mb) continue;
      const d = mb.delimiter || '/';
      if (leaf.includes(d)) { errors.push(`フォルダ名に「${d}」は使えません`); continue; }
      const i = path.lastIndexOf(d);
      const to = (i >= 0 ? path.slice(0, i + 1) : '') + leaf;
      if (to === path) continue;
      if (c.mailboxes.some(m => m.path === to)) { errors.push(`同じ階層に「${leaf}」がすでにあります`); continue; }
      try { await c.renameFolder(path, to); if (!first) first = { from: path, to, d }; } catch (e) { errors.push(e.message); }
    }
    if (!first && errors.length) throw new Error(errors[0]);
    if (first) {
      const { from, to, d } = first;
      for (const r of this.store.listRules()) {
        if (r.folder === from) this.store.upsertRule({ ...r, folder: to });
        else if (r.folder.startsWith(from + d)) this.store.upsertRule({ ...r, folder: to + r.folder.slice(from.length) });
      }
    }
    return { from: first && first.from, to: first && first.to };
  }

  /** 統合で中身がまったく同じになったルールは1つにまとめる */
  dedupeRules() {
    const seen = new Set();
    for (const r of [...this.store.listRules()]) {
      const sig = JSON.stringify([r.folder, r.match, [...r.accountIds].sort(), r.markRead, r.conditions.map(c => [c.field, String(c.value).toLowerCase()]).sort()]);
      if (seen.has(sig)) this.store.removeRule(r.id); else seen.add(sig);
    }
  }

  // ---- ルール ----
  async saveRule(rule, { applyExisting } = {}) {
    const r = { enabled: true, match: 'all', accountIds: [], markRead: false, ...rule, id: rule.id || crypto.randomUUID() };
    this.store.upsertRule(r);
    let moved = 0;
    for (const c of this.conns.values()) {
      if (r.accountIds.length && !r.accountIds.includes(c.id)) continue;
      try { await c.ensureFolder(r.folder); } catch (e) { /* 接続できていないアカウントは次回作成 */ }
      if (applyExisting) {
        try { moved += await c.applyRuleToExisting(r); } catch (e) { /* 次のアカウントへ */ }
      }
    }
    return { rule: r, moved };
  }

  async countRuleMatches(rule) {
    let n = 0;
    for (const c of this.conns.values()) {
      if (rule.accountIds && rule.accountIds.length && !rule.accountIds.includes(c.id)) continue;
      try { n += (await c.findExistingMatches(rule)).length; } catch (e) { /* noop */ }
    }
    return n;
  }
}

module.exports = { MailManager };
