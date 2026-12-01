'use strict';
// 1アカウント分の IMAP 接続
// watcher: 受信トレイを開きっぱなしにして IDLE（届いた瞬間にサーバーから通知が来る）
// worker : 他のフォルダの表示・移動など
const EventEmitter = require('events');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { findTextPart, decodePart, makePreview, hasAttachments } = require('./mime');
const { extractOtp } = require('./otp');
const { findRule, matchRule, toImapSearch } = require('./rules');

const INBOX = 'INBOX';
const LIST_LIMIT = 200;
const BACKOFF = [2000, 5000, 15000, 30000, 60000];
const SAFETY_CHECK_MS = 90 * 1000; // IDLE が黙って切れていた場合の保険

const toIso = d => { const t = new Date(d || Date.now()); return isNaN(t) ? new Date().toISOString() : t.toISOString(); };
const addr = a => (a ? { name: a.name || '', address: (a.address || '').toLowerCase() } : { name: '', address: '' });

class AccountConnection extends EventEmitter {
  constructor(account, deps) {
    super();
    this.account = account; // { id, email, label, color, provider, imap, smtp, username, password }
    this.deps = deps; // { store, getRules }
    this.state = 'idle';
    this.lastError = null;
    this.lastChecked = null;
    this.watcher = null;
    this.worker = null;
    this.workerConnecting = null;
    this.mailboxes = [];
    this.unseen = 0;
    this.stopped = false;
    this.retry = 0;
    this.queue = Promise.resolve();
    const cache = deps.store.readCache(account.id, INBOX);
    this.lastUid = (cache && cache.lastUid) || 0;
    this.uidValidity = cache && cache.uidValidity;
  }

  get id() { return this.account.id; }
  get isGmail() { return ['gmail', 'google-workspace'].includes(this.account.provider) || /imap\.gmail\.com$/.test(this.account.imap.host); }

  status() {
    return { accountId: this.id, state: this.state, lastError: this.lastError, lastChecked: this.lastChecked, unseen: this.unseen };
  }
  setState(state, err) {
    this.state = state;
    this.lastError = err ? friendlyError(err) : null;
    this.emit('status', this.status());
  }

  newClient(role) {
    const a = this.account;
    return new ImapFlow({
      // 既定では「最後の操作から15秒たつまでIDLEに戻らない」ため、その間に届いたメールの通知が遅れる。
      // 受信トレイ用の接続は0.3秒でIDLEに戻し、作業用の接続はIDLEしない。
      autoIdleDelay: role === 'watcher' ? 300 : undefined,
      disableAutoIdle: role === 'worker',
      host: a.imap.host,
      port: a.imap.port,
      secure: a.imap.secure !== false,
      auth: { user: a.username || a.email, pass: a.password },
      logger: false,
      maxIdleTime: 4 * 60 * 1000,
      clientInfo: { name: 'BullShitMails' },
      tls: { minVersion: 'TLSv1.2' }
    });
  }

  // 直列実行（新着処理が二重に走らないように）
  serial(fn) {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  async start() {
    this.stopped = false;
    clearTimeout(this.retryTimer);
    this.setState('connecting');
    const client = this.newClient('watcher');
    this.watcher = client;
    client.on('error', err => { this.lastError = friendlyError(err); });
    client.on('close', () => {
      if (this.watcher !== client) return;
      this.watcher = null;
      if (!this.stopped) {
        this.setState('offline', this.lastError ? { message: this.lastError } : null);
        this.scheduleReconnect();
      }
    });
    try {
      await client.connect();
      const mb = await client.mailboxOpen(INBOX);
      if (this.uidValidity && String(mb.uidValidity) !== String(this.uidValidity)) this.lastUid = 0;
      this.uidValidity = String(mb.uidValidity);
      client.on('exists', () => this.serial(() => this.checkNew()));
      let t;
      const changed = () => { clearTimeout(t); t = setTimeout(() => this.serial(() => this.syncInbox(true)), 800); };
      client.on('expunge', changed);
      client.on('flags', changed);
      this.retry = 0;
      this.setState('online');
      await this.serial(() => this.syncInbox(false));
      await this.serial(() => this.checkNew());
      this.refreshMailboxes().catch(() => {});
      clearInterval(this.safetyTimer);
      this.safetyTimer = setInterval(() => this.refresh().catch(() => {}), SAFETY_CHECK_MS);
    } catch (err) {
      this.setState('error', err);
      try { client.close(); } catch (e) { /* noop */ }
      if (!isAuthError(err)) this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    const wait = BACKOFF[Math.min(this.retry++, BACKOFF.length - 1)];
    this.retryTimer = setTimeout(() => this.start(), wait);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.safetyTimer);
    const w = this.watcher, k = this.worker;
    this.watcher = null; this.worker = null;
    for (const c of [w, k]) { if (c) { try { await c.logout(); } catch (e) { try { c.close(); } catch (e2) { /* noop */ } } } }
    this.setState('offline');
  }

  async restart() { await this.stop(); await this.start(); }

  async getWorker() {
    if (this.worker && this.worker.usable) return this.worker;
    if (this.workerConnecting) return this.workerConnecting;
    this.workerConnecting = (async () => {
      const c = this.newClient('worker');
      c.on('error', () => {});
      c.on('close', () => { if (this.worker === c) this.worker = null; });
      await c.connect();
      this.worker = c;
      return c;
    })();
    try { return await this.workerConnecting; } finally { this.workerConnecting = null; }
  }

  // 受信トレイなら watcher、それ以外は worker でフォルダを開いて処理する
  async withMailbox(path, fn) {
    if (path === INBOX && this.watcher && this.watcher.usable) return fn(this.watcher);
    const c = await this.getWorker();
    const lock = await c.getMailboxLock(path);
    try { return await fn(c); } finally { lock.release(); }
  }

  // ---------- 一覧 ----------
  async summarize(client, messages, mailbox) {
    const out = messages.map(m => {
      const env = m.envelope || {};
      return {
        accountId: this.id,
        mailbox,
        uid: m.uid,
        subject: env.subject || '(件名なし)',
        from: addr((env.from || [])[0] || (env.sender || [])[0]),
        to: (env.to || []).map(addr),
        cc: (env.cc || []).map(addr),
        date: toIso(env.date || m.internalDate),
        seen: m.flags ? m.flags.has('\\Seen') : false,
        flagged: m.flags ? m.flags.has('\\Flagged') : false,
        hasAttachments: hasAttachments(m.bodyStructure),
        messageId: env.messageId || '',
        preview: '',
        otp: null,
        _text: findTextPart(m.bodyStructure)
      };
    });
    // 本文の先頭 3KB だけを、パート番号ごとにまとめて取得
    const groups = new Map();
    for (const s of out) {
      if (!s._text) continue;
      const key = s._text.part;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    for (const [part, list] of groups) {
      const byUid = new Map(list.map(s => [s.uid, s]));
      const uids = list.map(s => s.uid);
      for (let i = 0; i < uids.length; i += 100) {
        try {
          for await (const m of client.fetch(uids.slice(i, i + 100), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: 3072 }] }, { uid: true })) {
            const s = byUid.get(m.uid);
            if (!s || !m.bodyParts) continue;
            const buf = m.bodyParts.get(part) || [...m.bodyParts.values()][0];
            const text = decodePart(buf, s._text);
            s.preview = makePreview(text);
            s.otp = extractOtp(s.subject, text);
          }
        } catch (e) { /* プレビューなしで続行 */ }
      }
    }
    for (const s of out) { if (!s.otp) s.otp = extractOtp(s.subject, ''); delete s._text; }
    return out;
  }

  async fetchRange(client, range, mailbox, byUid) {
    const msgs = [];
    for await (const m of client.fetch(range, { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true }, byUid ? { uid: true } : undefined)) msgs.push(m);
    return this.summarize(client, msgs, mailbox);
  }

  async syncInbox(emit) {
    const list = await this.syncMailbox(INBOX);
    if (emit) this.emit('mailbox', { accountId: this.id, mailbox: INBOX, messages: list });
    return list;
  }

  async syncMailbox(path) {
    return this.withMailbox(path, async client => {
      const exists = client.mailbox ? client.mailbox.exists : 0;
      let list = [];
      if (exists > 0) {
        const from = Math.max(1, exists - LIST_LIMIT + 1);
        list = await this.fetchRange(client, `${from}:*`, path, false);
      }
      list.sort((a, b) => new Date(b.date) - new Date(a.date));
      const cache = { uidValidity: client.mailbox && String(client.mailbox.uidValidity), messages: list };
      if (path === INBOX) {
        const maxUid = list.reduce((m, s) => Math.max(m, s.uid), 0);
        if (!this.lastUid) this.lastUid = maxUid; // 初回は既存メールを「新着」扱いしない
        cache.lastUid = this.lastUid;
        this.unseen = list.filter(s => !s.seen).length;
        this.emit('status', this.status());
      }
      this.deps.store.writeCache(this.id, path, cache);
      return list;
    });
  }

  cached(path) {
    const c = this.deps.store.readCache(this.id, path);
    return c ? c.messages : [];
  }

  // ---------- 新着 ----------
  async checkNew() {
    const client = this.watcher;
    if (!client || !client.usable) return [];
    const fresh = (await this.fetchRange(client, `${this.lastUid + 1}:*`, INBOX, true)).filter(s => s.uid > this.lastUid);
    this.lastChecked = new Date().toISOString();
    if (fresh.length === 0) { this.emit('status', this.status()); return []; }
    this.lastUid = Math.max(this.lastUid, ...fresh.map(s => s.uid));

    const rules = this.deps.getRules();
    const stayed = [];
    const moved = [];
    for (const s of fresh) {
      const rule = findRule(rules, this.id, s);
      if (rule) {
        try {
          if (rule.markRead) await client.messageFlagsAdd(String(s.uid), ['\\Seen'], { uid: true });
          await this.ensureFolder(rule.folder);
          await client.messageMove(String(s.uid), rule.folder, { uid: true });
          moved.push({ ...s, mailbox: rule.folder, seen: rule.markRead || s.seen, ruleFolder: rule.folder });
          continue;
        } catch (e) { /* 移動に失敗したら受信トレイに残す */ }
      }
      stayed.push(s);
    }
    const list = this.cached(INBOX);
    const merged = stayed.concat(list.filter(m => !fresh.some(f => f.uid === m.uid))).slice(0, LIST_LIMIT);
    merged.sort((a, b) => new Date(b.date) - new Date(a.date));
    this.unseen = merged.filter(s => !s.seen).length;
    this.deps.store.writeCache(this.id, INBOX, { uidValidity: this.uidValidity, lastUid: this.lastUid, messages: merged });
    this.emit('new', { accountId: this.id, inbox: stayed, moved });
    this.emit('mailbox', { accountId: this.id, mailbox: INBOX, messages: merged });
    this.emit('status', this.status());
    return fresh;
  }

  /** 「受信を確認」：サーバーに今すぐ問い合わせる */
  async refresh() {
    if (!this.watcher || !this.watcher.usable) {
      if (this.state !== 'connecting') { this.retry = 0; await this.start(); }
      return;
    }
    try {
      await this.watcher.noop();
      await this.serial(() => this.checkNew());
    } catch (e) {
      this.setState('offline', e);
      this.restart().catch(() => {});
    }
  }

  // ---------- フォルダ ----------
  async refreshMailboxes() {
    const c = await this.getWorker();
    const list = await c.list();
    this.mailboxes = list
      .filter(m => !(m.flags && m.flags.has('\\Noselect')))
      .map(m => ({ path: m.path, name: m.name, specialUse: m.specialUse || null, delimiter: m.delimiter }));
    this.emit('mailboxes', { accountId: this.id, mailboxes: this.mailboxes });
    return this.mailboxes;
  }

  special(use) {
    const m = this.mailboxes.find(x => x.specialUse === use);
    return m && m.path;
  }

  async ensureFolder(name) {
    if (!name || name === INBOX) return;
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    if (this.mailboxes.some(m => m.path === name)) return;
    const c = await this.getWorker();
    try { await c.mailboxCreate(name); } catch (e) { if (!/exist/i.test(String(e.responseText || e.message))) throw e; }
    await this.refreshMailboxes().catch(() => {});
  }

  // ---------- 1通 ----------
  async getMessage(path, uid) {
    return this.withMailbox(path, async client => {
      const m = await client.fetchOne(String(uid), { uid: true, source: true, flags: true }, { uid: true });
      if (!m) throw new Error('メールが見つかりません（移動または削除された可能性があります）');
      const parsed = await simpleParser(m.source, { skipImageLinks: true });
      if (!m.flags || !m.flags.has('\\Seen')) {
        client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => {});
        this.markSeenInCache(path, uid, true);
      }
      let html = parsed.html || null;
      const attachments = [];
      (parsed.attachments || []).forEach((a, i) => {
        if (a.contentId && html && a.contentDisposition !== 'attachment') {
          const cid = a.contentId.replace(/^<|>$/g, '');
          const dataUri = `data:${a.contentType};base64,${a.content.toString('base64')}`;
          html = html.split('cid:' + cid).join(dataUri);
          if (a.related) return;
        }
        attachments.push({ index: i, filename: a.filename || `添付${i + 1}`, contentType: a.contentType, size: a.size });
      });
      this.lastParsed = { key: `${path}:${uid}`, parsed };
      const listOf = v => (v ? v.value.map(addr) : []);
      return {
        accountId: this.id, mailbox: path, uid,
        subject: parsed.subject || '(件名なし)',
        from: addr(parsed.from && parsed.from.value[0]),
        to: listOf(parsed.to), cc: listOf(parsed.cc),
        replyTo: listOf(parsed.replyTo),
        date: (parsed.date || new Date()).toISOString(),
        messageId: parsed.messageId || '',
        references: [].concat(parsed.references || []),
        html, text: parsed.text || '',
        attachments,
        otp: extractOtp(parsed.subject, parsed.text || '')
      };
    });
  }

  async getAttachment(path, uid, index) {
    const key = `${path}:${uid}`;
    if (!this.lastParsed || this.lastParsed.key !== key) {
      await this.getMessage(path, uid);
    }
    const a = this.lastParsed.parsed.attachments[index];
    if (!a) throw new Error('添付ファイルが見つかりません');
    return { filename: a.filename || `添付${index + 1}`, content: a.content };
  }

  markSeenInCache(path, uid, seen) {
    const c = this.deps.store.readCache(this.id, path);
    if (!c) return;
    const m = c.messages.find(x => x.uid === uid);
    if (m) m.seen = seen;
    this.deps.store.writeCache(this.id, path, c);
    if (path === INBOX) { this.unseen = c.messages.filter(s => !s.seen).length; this.emit('status', this.status()); }
  }

  async setSeen(path, uid, seen) {
    await this.withMailbox(path, c => seen
      ? c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
      : c.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true }));
    this.markSeenInCache(path, uid, seen);
  }

  async move(path, uids, dest) {
    await this.ensureFolder(dest);
    const range = [].concat(uids).join(',');
    await this.withMailbox(path, c => c.messageMove(range, dest, { uid: true }));
    this.dropFromCache(path, [].concat(uids));
  }

  dropFromCache(path, uids) {
    const c = this.deps.store.readCache(this.id, path);
    if (!c) return;
    c.messages = c.messages.filter(m => !uids.includes(m.uid));
    this.deps.store.writeCache(this.id, path, c);
    if (path === INBOX) { this.unseen = c.messages.filter(s => !s.seen).length; this.emit('status', this.status()); }
  }

  async archive(path, uid) {
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const dest = this.isGmail ? (this.special('\\All') || '[Gmail]/All Mail') : (this.special('\\Archive') || 'Archive');
    await this.move(path, uid, dest);
  }

  async trash(path, uid) {
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const trash = this.special('\\Trash') || (this.isGmail ? '[Gmail]/Trash' : 'Trash');
    if (path === trash) {
      await this.withMailbox(path, c => c.messageDelete(String(uid), { uid: true }));
      this.dropFromCache(path, [uid]);
    } else {
      await this.move(path, uid, trash);
    }
  }

  // ---------- ルール ----------
  async findExistingMatches(rule) {
    const query = toImapSearch(rule);
    if (!query) return [];
    return this.withMailbox(INBOX, async client => {
      const uids = (await client.search(query, { uid: true })) || [];
      if (uids.length === 0) return [];
      const recent = uids.slice(-1000);
      const found = [];
      for await (const m of client.fetch(recent, { uid: true, envelope: true }, { uid: true })) {
        const env = m.envelope || {};
        const s = { subject: env.subject, from: addr((env.from || [])[0]), to: (env.to || []).map(addr), cc: (env.cc || []).map(addr) };
        if (matchRule({ ...rule, enabled: true, folder: rule.folder || '_' }, s)) found.push(m.uid);
      }
      return found;
    });
  }

  async applyRuleToExisting(rule) {
    const uids = await this.findExistingMatches(rule);
    if (uids.length === 0) return 0;
    await this.ensureFolder(rule.folder);
    await this.withMailbox(INBOX, async c => {
      if (rule.markRead) await c.messageFlagsAdd(uids.join(','), ['\\Seen'], { uid: true });
      await c.messageMove(uids.join(','), rule.folder, { uid: true });
    });
    this.dropFromCache(INBOX, uids);
    this.emit('mailbox', { accountId: this.id, mailbox: INBOX, messages: this.cached(INBOX) });
    return uids.length;
  }

  // ---------- 検索 ----------
  async search(path, q) {
    return this.withMailbox(path, async client => {
      const uids = (await client.search({ or: [{ subject: q }, { from: q }, { body: q }] }, { uid: true })) || [];
      if (uids.length === 0) return [];
      const list = await this.fetchRange(client, uids.slice(-100), path, true);
      return list.sort((a, b) => new Date(b.date) - new Date(a.date));
    });
  }

  async appendSent(raw) {
    if (this.isGmail) return; // Gmail は送信時に自動で送信済みに入る
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const sent = this.special('\\Sent') || 'Sent';
    await this.ensureFolder(sent);
    const c = await this.getWorker();
    await c.append(sent, raw, ['\\Seen']);
  }
}

function isAuthError(err) {
  return !!(err && (err.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|authentication failed|LOGIN failed/i.test(String(err.responseText || err.message))));
}

function friendlyError(err) {
  if (!err) return null;
  if (isAuthError(err)) return 'ログインできませんでした。メールアドレスかパスワード（Gmailはアプリパスワード）を確認してください';
  const code = err.code || '';
  if (code === 'ENOTFOUND') return 'サーバーが見つかりません。サーバー名を確認してください';
  if (code === 'ECONNREFUSED') return 'サーバーに接続を拒否されました';
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'NoConnection') return 'サーバーとの接続が切れました。再接続します';
  if (/certificate|CERT/i.test(String(err.message))) return 'サーバー証明書を確認できませんでした。サーバー名を確認してください';
  return String(err.responseText || err.message || err);
}

module.exports = { AccountConnection, INBOX, friendlyError, isAuthError };
