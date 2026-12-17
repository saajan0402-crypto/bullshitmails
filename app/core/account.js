'use strict';
// 1アカウント分の IMAP 接続
// watcher: 受信トレイを開きっぱなしにして IDLE（届いた瞬間にサーバーから通知が来る）
// worker : 他のフォルダの表示・移動など
const EventEmitter = require('events');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { findTextPart, decodePart, makePreview, hasAttachments, stripHtml } = require('./mime');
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
    this.reader = null;            // 本文表示専用の接続（一覧の同期待ちに巻き込まれないように）
    this.readerConnecting = null;
    this.bodyCache = new Map();    // 開いた・先読みしたメール本文（最近の80通）
    this.inflight = new Map();
    this.prefetchQueue = [];
    this.prefetching = false;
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
      clientInfo: { name: 'BullShitJobs' },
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
    const w = this.watcher, k = this.worker, r = this.reader;
    this.watcher = null; this.worker = null; this.reader = null;
    this.prefetchQueue = [];
    for (const c of [w, k, r]) { if (c) { try { await c.logout(); } catch (e) { try { c.close(); } catch (e2) { /* noop */ } } } }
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

  async getReader() {
    if (this.reader && this.reader.usable) return this.reader;
    if (this.readerConnecting) return this.readerConnecting;
    this.readerConnecting = (async () => {
      const c = this.newClient('worker');
      c.on('error', () => {});
      c.on('close', () => { if (this.reader === c) this.reader = null; });
      await c.connect();
      this.reader = c;
      return c;
    })();
    try { return await this.readerConnecting; } finally { this.readerConnecting = null; }
  }

  async withReader(path, fn) {
    const c = await this.getReader();
    const lock = await c.getMailboxLock(path);
    try { return await fn(c); } finally { lock.release(); }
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
    // プレビューは新しい40通だけ（初めて開くフォルダを速く表示するため）
    const previewTargets = new Set(out.map(s => s.uid).sort((a, b) => b - a).slice(0, 40));
    const groups = new Map();
    for (const s of out) {
      if (!previewTargets.has(s.uid)) continue;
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
    // 別の接続での変更（フラグだけの通知）が混ざることがあるので、uid と封筒のあるものだけ使う
    for await (const m of client.fetch(range, { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true }, byUid ? { uid: true } : undefined)) if (m && m.uid && m.envelope) msgs.push(m);
    return this.summarize(client, msgs, mailbox);
  }

  async syncInbox(emit) {
    const list = await this.syncMailbox(INBOX);
    if (emit) this.emit('mailbox', { accountId: this.id, mailbox: INBOX, messages: list });
    return list;
  }

  async syncMailbox(path) {
    return this.withMailbox(path, async client => {
      if (client !== this.watcher) await client.noop(); // 開きっぱなしの接続の件数を最新にする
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
  cacheKey(path, uid) { return `${path}:${uid}`; }

  cachePut(key, detail) {
    this.bodyCache.delete(key);
    this.bodyCache.set(key, detail);
    while (this.bodyCache.size > 80) this.bodyCache.delete(this.bodyCache.keys().next().value);
  }

  /**
   * メール本文を取得する。
   * - 一度開いた／先読みしたメールはメモリから即座に返す
   * - 400KB 以下はまるごと取得、それより大きい（添付が重い）メールは本文と埋め込み画像だけ取得し、
   *   添付ファイルは保存するときに初めてダウンロードする
   */
  async getMessage(path, uid, { prefetch = false } = {}) {
    const key = this.cacheKey(path, uid);
    let detail = this.bodyCache.get(key);
    if (!detail) {
      if (!this.inflight.has(key)) {
        const p = this.loadMessage(path, uid).finally(() => this.inflight.delete(key));
        this.inflight.set(key, p);
      }
      detail = await this.inflight.get(key);
      this.cachePut(key, detail);
    }
    if (!prefetch && !detail.seen) {
      detail.seen = true;
      this.withReader(path, c => c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })).catch(() => {});
      this.markSeenInCache(path, uid, true);
    }
    return detail;
  }

  async loadMessage(path, uid) {
    return this.withReader(path, async client => {
      const head = await client.fetchOne(String(uid), { uid: true, size: true, flags: true, bodyStructure: true, envelope: true, headers: ['references', 'in-reply-to'] }, { uid: true });
      if (!head) throw new Error('メールが見つかりません（移動または削除された可能性があります）');
      const seen = head.flags ? head.flags.has('\\Seen') : false;
      if ((head.size || 0) <= 400 * 1024) {
        const m = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
        const d = await this.parseFull(path, uid, m.source);
        return { ...d, seen };
      }
      return { ...(await this.loadPartial(client, path, uid, head)), seen };
    });
  }

  async parseFull(path, uid, source) {
    const parsed = await simpleParser(source, { skipImageLinks: true });
    let html = parsed.html || null;
    const attachments = [];
    (parsed.attachments || []).forEach((a, i) => {
      if (a.contentId && html && a.contentDisposition !== 'attachment') {
        const cid = a.contentId.replace(/^<|>$/g, '');
        if (html.includes('cid:' + cid)) {
          html = html.split('cid:' + cid).join(`data:${a.contentType};base64,${a.content.toString('base64')}`);
          if (a.related) return;
        }
      }
      attachments.push({ index: i, filename: a.filename || `添付${i + 1}`, contentType: a.contentType, size: a.size });
    });
    this.lastParsed = { key: this.cacheKey(path, uid), parsed };
    const listOf = v => (v ? v.value.map(addr) : []);
    return {
      accountId: this.id, mailbox: path, uid,
      subject: parsed.subject || '(件名なし)',
      from: addr(parsed.from && parsed.from.value[0]),
      to: listOf(parsed.to), cc: listOf(parsed.cc), replyTo: listOf(parsed.replyTo),
      date: (parsed.date || new Date()).toISOString(),
      messageId: parsed.messageId || '',
      references: [].concat(parsed.references || []),
      html, text: parsed.text || '',
      attachments,
      otp: extractOtp(parsed.subject, parsed.text || '')
    };
  }

  async loadPartial(client, path, uid, head) {
    const env = head.envelope || {};
    const parts = { plain: null, html: null, inline: [], files: [] };
    (function walk(n) {
      if (!n) return;
      const type = String(n.type || '').toLowerCase();
      const disp = String(n.disposition || '').toLowerCase();
      const fname = (n.dispositionParameters && n.dispositionParameters.filename) || (n.parameters && n.parameters.name);
      if (n.childNodes && n.childNodes.length) { n.childNodes.forEach(walk); return; }
      if (disp !== 'attachment' && type === 'text/plain' && !parts.plain && !fname) parts.plain = n;
      else if (disp !== 'attachment' && type === 'text/html' && !parts.html && !fname) parts.html = n;
      else if (n.id && type.startsWith('image/') && disp !== 'attachment' && (n.size || 0) < 1024 * 1024) parts.inline.push(n);
      else parts.files.push({ part: n.part, filename: fname || `添付（${type}）`, contentType: type, size: n.size || 0 });
    })(head.bodyStructure);

    const readPart = async part => {
      const dl = await client.download(String(uid), part, { uid: true });
      if (!dl || !dl.content) return Buffer.alloc(0);
      const chunks = [];
      for await (const ch of dl.content) chunks.push(ch);
      return Buffer.concat(chunks);
    };
    const text = parts.plain ? (await readPart(parts.plain.part)).toString('utf8') : '';
    let html = parts.html ? (await readPart(parts.html.part)).toString('utf8') : null;
    if (html) {
      for (const img of parts.inline) {
        const cid = String(img.id).replace(/^<|>$/g, '');
        if (!html.includes('cid:' + cid)) { parts.files.push({ part: img.part, filename: `画像（${img.type}）`, contentType: img.type, size: img.size || 0 }); continue; }
        const buf = await readPart(img.part);
        html = html.split('cid:' + cid).join(`data:${img.type};base64,${buf.toString('base64')}`);
      }
    }
    const refsRaw = head.headers ? head.headers.toString() : '';
    const references = (refsRaw.match(/<[^>]+>/g) || []);
    const bodyText = text || (html ? stripHtml(html) : '');
    return {
      accountId: this.id, mailbox: path, uid,
      subject: env.subject || '(件名なし)',
      from: addr((env.from || [])[0]),
      to: (env.to || []).map(addr), cc: (env.cc || []).map(addr), replyTo: (env.replyTo || []).map(addr),
      date: toIso(env.date || head.internalDate),
      messageId: env.messageId || '',
      references,
      html, text: bodyText,
      attachments: parts.files.map(f => ({ index: 'part:' + f.part, filename: f.filename, contentType: f.contentType, size: f.size })),
      otp: extractOtp(env.subject, bodyText)
    };
  }

  /** 一覧に出ているメールを裏で先読みしておく（クリックしたとき即表示するため） */
  prefetch(path, uids) {
    const keys = new Set(this.prefetchQueue.map(x => this.cacheKey(x.path, x.uid)));
    const add = uids.filter(u => !this.bodyCache.has(this.cacheKey(path, u)) && !keys.has(this.cacheKey(path, u))).map(uid => ({ path, uid }));
    this.prefetchQueue = add.concat(this.prefetchQueue).slice(0, 30);
    if (!this.prefetching) this.runPrefetch();
  }

  async runPrefetch() {
    this.prefetching = true;
    try {
      while (this.prefetchQueue.length && !this.stopped) {
        const { path, uid } = this.prefetchQueue.shift();
        try { await this.getMessage(path, uid, { prefetch: true }); } catch (e) { /* 次へ */ }
      }
    } finally { this.prefetching = false; }
  }

  async getAttachment(path, uid, index) {
    if (typeof index === 'string' && index.startsWith('part:')) {
      const part = index.slice(5);
      const detail = this.bodyCache.get(this.cacheKey(path, uid));
      const meta = detail && detail.attachments.find(a => a.index === index);
      return this.withReader(path, async c => {
        const dl = await c.download(String(uid), part, { uid: true, decodeText: false });
        if (!dl || !dl.content) throw new Error('添付ファイルが見つかりません');
        const chunks = [];
        for await (const ch of dl.content) chunks.push(ch);
        return { filename: (dl.meta && dl.meta.filename) || (meta && meta.filename) || `添付_${part}`, content: Buffer.concat(chunks) };
      });
    }
    const key = this.cacheKey(path, uid);
    if (!this.lastParsed || this.lastParsed.key !== key) {
      const m = await this.withReader(path, c => c.fetchOne(String(uid), { uid: true, source: true }, { uid: true }));
      if (!m) throw new Error('メールが見つかりません');
      await this.parseFull(path, uid, m.source);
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
    const d = this.bodyCache.get(this.cacheKey(path, uid));
    if (d) d.seen = seen;
  }

  /** お気に入り（IMAP の \\Flagged。Gmail ではスター）を付ける／外す */
  async setFlagged(path, uid, flagged) {
    await this.withMailbox(path, c => flagged
      ? c.messageFlagsAdd(String(uid), ['\\Flagged'], { uid: true })
      : c.messageFlagsRemove(String(uid), ['\\Flagged'], { uid: true }));
    const c = this.deps.store.readCache(this.id, path);
    if (c) {
      const m = c.messages.find(x => x.uid === uid);
      if (m) { m.flagged = flagged; this.deps.store.writeCache(this.id, path, c); }
    }
    const d = this.bodyCache.get(this.cacheKey(path, uid));
    if (d) d.flagged = flagged;
    return flagged;
  }

  /** お気に入りの一覧（一覧に読み込んでいない古いメールも、サーバーから探す。新しい300通まで） */
  async listFlagged(path) {
    return this.withMailbox(path, async c => {
      const uids = ((await c.search({ flagged: true }, { uid: true })) || []).sort((a, b) => b - a).slice(0, 300);
      if (!uids.length) return [];
      const list = await this.fetchRange(c, uids.join(','), path, true);
      const want = new Set(uids);
      return list.filter(m => m.flagged && want.has(m.uid)).sort((a, b) => new Date(b.date) - new Date(a.date));
    });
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

  // ---------- フォルダ操作 ----------
  async markAllRead(path) {
    const n = await this.withMailbox(path, async c => {
      const uids = (await c.search({ seen: false }, { uid: true })) || [];
      if (uids.length) await c.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
      return uids.length;
    });
    const cache = this.deps.store.readCache(this.id, path);
    if (cache) {
      cache.messages.forEach(m => { m.seen = true; });
      this.deps.store.writeCache(this.id, path, cache);
      this.emit('mailbox', { accountId: this.id, mailbox: path, messages: cache.messages });
    }
    if (path === INBOX) { this.unseen = 0; this.emit('status', this.status()); }
    for (const d of this.bodyCache.values()) if (d.mailbox === path) d.seen = true;
    return n;
  }

  // 開きっぱなしの接続は件数が古いことがあるので、サーバーに今の中身を問い合わせる
  async currentUids(c) {
    await c.noop();
    return (await c.search({ all: true }, { uid: true })) || [];
  }

  /** フォルダの中のメールをすべてゴミ箱へ（フォルダとルールは残す） */
  async emptyFolder(path) {
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const trash = this.special('\\Trash') || (this.isGmail ? '[Gmail]/Trash' : 'Trash');
    if (path === trash) throw new Error('ゴミ箱はこの操作の対象外です');
    await this.ensureFolder(trash);
    const n = await this.withMailbox(path, async c => {
      const uids = await this.currentUids(c);
      if (uids.length) await c.messageMove(uids, trash, { uid: true });
      return uids.length;
    });
    this.deps.store.writeCache(this.id, path, { messages: [] });
    this.emit('mailbox', { accountId: this.id, mailbox: path, messages: [] });
    return n;
  }

  /** フォルダを削除。中のメールは受信トレイに戻す */
  async deleteFolder(path) {
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const mb = this.mailboxes.find(m => m.path === path);
    if (!mb) return 0;
    if (path === INBOX || mb.specialUse) throw new Error('このフォルダは削除できません');
    const d = mb.delimiter || '/';
    if (this.mailboxes.some(m => m.path.startsWith(path + d))) throw new Error(`「${mb.name}」の中にフォルダがあります。先に中のフォルダを削除してください`);
    const moved = await this.withMailbox(path, async c => {
      const uids = await this.currentUids(c);
      if (uids.length) await c.messageMove(uids, INBOX, { uid: true });
      const left = await this.currentUids(c);
      if (left.length) throw new Error('メールを受信トレイに戻しきれなかったため、フォルダは削除しませんでした');
      return uids.length;
    });
    // 削除するフォルダを開いたままの接続があれば閉じる
    for (const c of [this.reader, this.worker]) {
      if (c && c.usable && c.mailbox && c.mailbox.path === path) { try { await c.mailboxClose(); } catch (e) { /* noop */ } }
    }
    const c = await this.getWorker();
    await c.mailboxDelete(path);
    await this.refreshMailboxes().catch(() => {});
    if (moved) this.serial(() => this.syncInbox(true)).catch(() => {});
    return moved;
  }

  /** フォルダの場所を変える（親を変更）。子フォルダもサーバー側で一緒に移動する */
  async renameFolder(oldPath, newPath) {
    if (oldPath === newPath) return;
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const mb = this.mailboxes.find(m => m.path === oldPath);
    if (!mb) throw new Error('フォルダが見つかりません');
    if (oldPath === INBOX || mb.specialUse) throw new Error('このフォルダは移動できません');
    if (this.mailboxes.some(m => m.path === newPath)) throw new Error('移動先に同じ名前のフォルダがあります');
    const d = mb.delimiter || '/';
    for (const c of [this.reader, this.worker]) {
      const cur = c && c.usable && c.mailbox && c.mailbox.path;
      if (cur && (cur === oldPath || cur.startsWith(oldPath + d))) { try { await c.mailboxClose(); } catch (e) { /* noop */ } }
    }
    const c = await this.getWorker();
    await c.mailboxRename(oldPath, newPath);
    for (const [k, v] of this.bodyCache) if (v.mailbox === oldPath || v.mailbox.startsWith(oldPath + d)) this.bodyCache.delete(k);
    await this.refreshMailboxes().catch(() => {});
  }

  /**
   * 同じ名前のフォルダへ統合する：src の中身（メールと子フォルダ）を dst に移してから src を消す。
   * 子フォルダも同じ名前があれば中で統合、なければそのまま移動する。
   * @returns 移したメールの件数
   */
  async mergeFolder(src, dst) {
    if (this.mailboxes.length === 0) await this.refreshMailboxes().catch(() => {});
    const mb = this.mailboxes.find(m => m.path === src);
    if (!mb) throw new Error('フォルダが見つかりません');
    if (src === INBOX || mb.specialUse) throw new Error('このフォルダは統合できません');
    const d = mb.delimiter || '/';
    if (dst === src || dst.startsWith(src + d)) throw new Error('フォルダを自分の中には統合できません');
    let moved = 0;
    // 子フォルダ（直下だけ。孫は再帰で処理される）
    const children = this.mailboxes.filter(m => m.path.startsWith(src + d) && !m.path.slice(src.length + d.length).includes(d)).map(m => m.path);
    for (const child of children) {
      const leaf = child.slice(src.length + d.length);
      const target = dst + d + leaf;
      if (this.mailboxes.some(m => m.path === target)) moved += await this.mergeFolder(child, target);
      else await this.renameFolder(child, target);
    }
    // メール
    moved += await this.withMailbox(src, async c => {
      const uids = await this.currentUids(c);
      if (uids.length) await c.messageMove(uids, dst, { uid: true });
      const left = await this.currentUids(c);
      if (left.length) throw new Error('メールを移しきれなかったため、統合を中止しました');
      return uids.length;
    });
    for (const c of [this.reader, this.worker]) {
      if (c && c.usable && c.mailbox && c.mailbox.path === src) { try { await c.mailboxClose(); } catch (e) { /* noop */ } }
    }
    const w = await this.getWorker();
    await w.mailboxDelete(src);
    for (const [k, v] of this.bodyCache) if (v.mailbox === src) this.bodyCache.delete(k);
    this.deps.store.writeCache(this.id, src, { messages: [] });
    await this.refreshMailboxes().catch(() => {});
    return moved;
  }

  /** 親フォルダ（null なら最上位）の下に置いたときの新しいパスを計算する */
  pathUnder(oldPath, parentPath) {
    const mb = this.mailboxes.find(m => m.path === oldPath);
    const d = (mb && mb.delimiter) || '/';
    const leaf = oldPath.split(d).pop();
    if (parentPath) return parentPath + d + leaf;
    // Xserver・お名前.com 型（INBOX.xxx）のサーバーは最上位も INBOX の下
    return oldPath.startsWith(INBOX + d) ? INBOX + d + leaf : leaf;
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
