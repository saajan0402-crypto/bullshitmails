'use strict';
// ゲスト入力のサジェスト用の「よく関わる人」の一覧。
// 材料はこの端末にあるものだけ（新しい許可はいらない）：
//   1) Googleカレンダーの過去1年〜先2か月の予定のゲスト（いちばん重い）
//   2) メール（送ったメールの宛先・CC は重め、受け取ったメールの差出人は軽め）
// 最近のやりとりほど点数が高い（半減期90日）。結果は30分おぼえておく。

const fs = require('fs');
const path = require('path');

const DAY = 86400000;
const HALF_LIFE = 90 * DAY;
const CACHE_MS = 30 * 60 * 1000;
const NOISE = /(^|[._-])(no-?reply|do-?not-?reply|noreply|mailer-daemon|postmaster|notifications?|notify|info|news|newsletter|support|magazine|bounce|alerts?|billing|receipts?|orders?)([._+-]|@)|@(.*\.)?(resource\.calendar\.google\.com|group\.calendar\.google\.com|calendar-notification\.google\.com)$/i;
const VALID = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

class Contacts {
  constructor(store, gcal) { this.store = store; this.gcal = gcal; this.cache = null; this.building = null; }

  own() {
    const set = new Set();
    for (const a of this.store.listAccounts()) if (a.email) set.add(a.email.toLowerCase());
    const g = this.gcal && this.gcal.status ? this.gcal.status() : null;
    if (g && g.email) set.add(String(g.email).toLowerCase());
    return set;
  }

  async build() {
    const now = Date.now();
    const own = this.own();
    const map = new Map();
    const add = (email, name, weight, when, src) => {
      const e = String(email || '').trim().toLowerCase();
      if (!VALID.test(e) || own.has(e) || NOISE.test(e)) return;
      const t = Number.isFinite(when) ? when : now;
      const decay = Math.pow(0.5, Math.max(0, now - t) / HALF_LIFE);
      const c = map.get(e) || { email: e, name: '', score: 0, meetings: 0, mails: 0, last: 0 };
      c.score += weight * decay;
      if (name && (!c.name || src === 'cal')) c.name = String(name).replace(/^["']|["']$/g, '').trim();
      if (src === 'cal') c.meetings++; else c.mails++;
      if (t > c.last && t <= now + 62 * DAY) c.last = t;
      map.set(e, c);
    };

    // 1) カレンダー
    try {
      const st = this.gcal.status();
      if (st && st.connected && !st.needsReauth) {
        const cals = (await this.gcal.listCalendars()).filter(c => c.writable).map(c => c.id);
        const events = await this.gcal.listEvents(cals, new Date(now - 365 * DAY).toISOString(), new Date(now + 62 * DAY).toISOString());
        for (const ev of events) {
          const when = Date.parse(ev.start) || now;
          const w = ev.organizerSelf === false ? 3 : 5; // 自分が招待した予定のゲストは特に重く
          for (const g of ev.guests || []) add(g.email, g.name, w, when, 'cal');
        }
      }
    } catch (e) { /* カレンダーが使えなくてもメールだけで作る */ }

    // 2) メール（この端末に保存している一覧）
    try {
      const root = this.store.cacheDir;
      for (const acc of fs.existsSync(root) ? fs.readdirSync(root) : []) {
        const dir = path.join(root, acc);
        if (!fs.statSync(dir).isDirectory()) continue;
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.json')) continue;
          let box = '';
          try { box = Buffer.from(f.slice(0, -5), 'base64url').toString('utf8'); } catch (e) { /* noop */ }
          const sent = /sent|送信/i.test(box);
          let data;
          try { data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
          for (const m of (data && data.messages) || []) {
            const when = Date.parse(m.date) || now;
            if (sent) { for (const a of [...(m.to || []), ...(m.cc || [])]) add(a.address, a.name, 2, when, 'mail'); }
            else {
              if (m.from) add(m.from.address, m.from.name, 1, when, 'mail');
              for (const a of m.cc || []) add(a.address, a.name, 0.5, when, 'mail');
            }
          }
        }
      }
    } catch (e) { /* noop */ }

    const list = [...map.values()].sort((a, b) => b.score - a.score).slice(0, 3000);
    this.cache = { at: Date.now(), list };
    return list;
  }

  async list(force) {
    if (!force && this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.list;
    if (!this.building) this.building = this.build().finally(() => { this.building = null; });
    return this.building;
  }

  /** query に合う人（メールアドレスか名前の一部）。空なら「よく招待する人」 */
  async suggest(query, exclude, limit = 8) {
    const list = await this.list();
    const ex = new Set((exclude || []).map(x => String(x).toLowerCase()));
    const q = String(query || '').trim().toLowerCase();
    const pick = c => ({ email: c.email, name: c.name, meetings: c.meetings, mails: c.mails });
    if (!q) return list.filter(c => c.meetings > 0 && !ex.has(c.email)).slice(0, limit).map(pick);
    const scored = [];
    for (const c of list) {
      if (ex.has(c.email)) continue;
      const local = c.email.split('@')[0], name = (c.name || '').toLowerCase();
      let rank = -1;
      if (c.email.startsWith(q) || local.startsWith(q)) rank = 3;
      else if (name.startsWith(q) || name.split(/[\s　]+/).some(w => w.startsWith(q))) rank = 2;
      else if (q.length >= 2 && (c.email.includes(q) || name.includes(q))) rank = 1; // 1文字のときは先頭が合う人だけ
      if (rank >= 0) scored.push({ c, rank });
    }
    scored.sort((a, b) => b.rank - a.rank || b.c.score - a.c.score);
    return scored.slice(0, limit).map(x => pick(x.c));
  }
}

module.exports = { Contacts };
