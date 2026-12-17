'use strict';
// Google アカウント連携（OAuth 2.0 / ループバック + PKCE）と Google Calendar API
// クライアントIDとシークレットはユーザーが自分の Google Cloud プロジェクトで発行し、アプリの設定に入れる。
// （公開リポジトリには入れない）
const http = require('http');
const crypto = require('crypto');
const EventEmitter = require('events');

const OAUTH_BASE = process.env.BSM_GOOGLE_OAUTH || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.BSM_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token';
const API = process.env.BSM_GOOGLE_API || 'https://www.googleapis.com/calendar/v3';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar'];

const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function decodeJwtEmail(idToken) {
  try { return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64').toString()).email || ''; } catch (e) { return ''; }
}

class GoogleCalendar extends EventEmitter {
  /**
   * store: 設定とシークレット（暗号化）を持つ Store
   * openUrl: 既定のブラウザでURLを開く関数
   */
  constructor(store, openUrl) {
    super();
    this.store = store;
    this.openUrl = openUrl;
    this.access = null; // { token, expires }
    this.pendingAuth = null;
  }

  config() { return this.store.getSettings().google || {}; }
  setConfig(patch) { return this.store.setSettings({ google: { ...this.config(), ...patch } }).google; }

  status() {
    const c = this.config();
    return {
      configured: !!(c.clientId && this.store.getSecret('google.clientSecret')),
      connected: !!this.store.getSecret('google.refreshToken'),
      email: c.email || '',
      clientId: c.clientId || '',
      needsReauth: !!c.needsReauth,
      hidden: c.hidden || []
    };
  }

  saveClient(clientId, clientSecret) {
    const id = String(clientId || '').trim();
    if (!/\.apps\.googleusercontent\.com$/.test(id)) throw new Error('クライアントIDの形式が違います（…apps.googleusercontent.com で終わる文字列です）');
    this.setConfig({ clientId: id });
    if (clientSecret) this.store.setSecret('google.clientSecret', String(clientSecret).trim());
    return this.status();
  }

  // ---------- ログイン ----------
  async signIn() {
    const { clientId } = this.config();
    const secret = this.store.getSecret('google.clientSecret');
    if (!clientId || !secret) throw new Error('先にクライアントIDとシークレットを登録してください');
    if (this.pendingAuth) this.pendingAuth.cancel();

    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));

    const result = await new Promise((resolve, reject) => {
      let timer;
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/') { res.writeHead(404); res.end(); return; }
        const done = (ok, msg) => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!doctype html><meta charset="utf-8"><title>BullShitJobs</title><body style="font-family:sans-serif;padding:48px;background:#F6F6F3;color:#16181B"><h2>${ok ? 'ログインできました' : 'ログインできませんでした'}</h2><p>${msg}</p><p>このタブは閉じて、BullShitJobs に戻ってください。</p></body>`);
        };
        if (url.searchParams.get('state') !== state) { done(false, '確認用の値が一致しません。もう一度お試しください。'); return; }
        const err = url.searchParams.get('error');
        if (err) { done(false, err === 'access_denied' ? 'アクセスが許可されませんでした。' : err); finish(new Error(err === 'access_denied' ? 'Google側で許可されませんでした' : err)); return; }
        const code = url.searchParams.get('code');
        done(true, 'カレンダーとの連携を設定しています。');
        finish(null, code);
      });
      const finish = (e, code) => { clearTimeout(timer); server.close(); this.pendingAuth = null; e ? reject(e) : resolve({ code, port: server.address() ? server.address().port : 0 }); };
      server.on('error', e => finish(e));
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        this.redirectUri = `http://127.0.0.1:${port}`;
        const q = new URLSearchParams({
          client_id: clientId, redirect_uri: this.redirectUri, response_type: 'code',
          scope: SCOPES.join(' '), code_challenge: challenge, code_challenge_method: 'S256',
          access_type: 'offline', prompt: 'consent', state
        });
        this.openUrl(`${OAUTH_BASE}?${q}`);
      });
      timer = setTimeout(() => finish(new Error('ログインが5分以内に完了しなかったため中止しました')), 5 * 60 * 1000);
      this.pendingAuth = { cancel: () => finish(new Error('ログインを中止しました')) };
    });

    const tok = await this.tokenRequest({
      grant_type: 'authorization_code', code: result.code, code_verifier: verifier,
      redirect_uri: this.redirectUri, client_id: clientId, client_secret: secret
    });
    if (!tok.refresh_token) throw new Error('Googleから更新用のトークンが返りませんでした。もう一度ログインしてください');
    this.store.setSecret('google.refreshToken', tok.refresh_token);
    this.access = { token: tok.access_token, expires: Date.now() + (tok.expires_in - 60) * 1000 };
    this.setConfig({ email: decodeJwtEmail(tok.id_token || ''), needsReauth: false });
    this.emit('status', this.status());
    return this.status();
  }

  signOut() {
    const rt = this.store.getSecret('google.refreshToken');
    if (rt && !process.env.BSM_GOOGLE_TOKEN) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(rt)}`, { method: 'POST' }).catch(() => {});
    this.store.setSecret('google.refreshToken', null);
    this.access = null;
    this.setConfig({ email: '', needsReauth: false });
    this.emit('status', this.status());
    return this.status();
  }

  async tokenRequest(params) {
    const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.error === 'invalid_grant' ? 'Googleのログインが切れました。設定からもう一度ログインしてください' : `Googleの認証に失敗しました（${j.error_description || j.error || r.status}）`);
      e.code = j.error;
      throw e;
    }
    return j;
  }

  async token() {
    if (this.access && this.access.expires > Date.now()) return this.access.token;
    const rt = this.store.getSecret('google.refreshToken');
    if (!rt) throw new Error('Googleカレンダーに接続していません');
    try {
      const tok = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: rt, client_id: this.config().clientId, client_secret: this.store.getSecret('google.clientSecret') });
      this.access = { token: tok.access_token, expires: Date.now() + (tok.expires_in - 60) * 1000 };
      return this.access.token;
    } catch (e) {
      if (e.code === 'invalid_grant') { this.setConfig({ needsReauth: true }); this.emit('status', this.status()); }
      throw e;
    }
  }

  async api(method, path, { query, body } = {}, retry = true) {
    const url = `${API}${path}${query ? '?' + new URLSearchParams(query) : ''}`;
    const r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    if (r.status === 401 && retry) { this.access = null; return this.api(method, path, { query, body }, false); }
    if (r.status === 204) return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Googleカレンダー：${(j.error && j.error.message) || r.status}`);
    return j;
  }

  // ---------- カレンダー ----------
  async listCalendars() {
    const j = await this.api('GET', '/users/me/calendarList', { query: { maxResults: '250' } });
    return (j.items || []).map(c => ({
      id: c.id, name: c.summaryOverride || c.summary, color: c.backgroundColor || '#1C7ED6',
      primary: !!c.primary, writable: ['owner', 'writer'].includes(c.accessRole), timeZone: c.timeZone
    })).sort((a, b) => (b.primary - a.primary) || a.name.localeCompare(b.name, 'ja'));
  }

  async listEvents(calendarIds, timeMin, timeMax) {
    const out = [];
    await Promise.all(calendarIds.map(async calId => {
      let pageToken;
      do {
        const j = await this.api('GET', `/calendars/${encodeURIComponent(calId)}/events`, {
          query: { singleEvents: 'true', orderBy: 'startTime', timeMin, timeMax, maxResults: '2500', ...(pageToken ? { pageToken } : {}) }
        });
        for (const e of j.items || []) if (e.status !== 'cancelled') out.push(normalizeEvent(e, calId));
        pageToken = j.nextPageToken;
      } while (pageToken);
    }));
    return out;
  }

  /**
   * ev = { calendarId, title, start, end, allDay, location, description, guests: [email], meet: bool }
   * notify = true のときゲストに招待／変更メールを送る
   */
  async createEvent(ev, { notify }) {
    const body = toGoogle(ev);
    if (ev.meet) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    const j = await this.api('POST', `/calendars/${encodeURIComponent(ev.calendarId)}/events`, {
      query: { conferenceDataVersion: '1', sendUpdates: notify ? 'all' : 'none' }, body
    });
    return normalizeEvent(j, ev.calendarId);
  }

  async updateEvent(ev, { notify, scope } = {}) {
    if (ev.recurringEventId && (scope === 'all' || scope === 'following')) {
      const body = toGoogle(ev); delete body.start; delete body.end;
      if (ev.meet === false && ev.meetUrl) body.conferenceData = null;
      return this.updateSeries(ev, body, scope, { notify, meet: !!ev.meet });
    }
    // カレンダーを変えた：先に移してから中身を保存
    if (ev.fromCalendarId && ev.fromCalendarId !== ev.calendarId && !ev.recurringEventId) await this.moveToCalendar({ calendarId: ev.fromCalendarId, id: ev.id }, ev.calendarId);
    const body = toGoogle(ev);
    if (ev.meet && !ev.meetUrl) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    if (ev.meet === false && ev.meetUrl) body.conferenceData = null;
    const j = await this.api('PATCH', `/calendars/${encodeURIComponent(ev.calendarId)}/events/${encodeURIComponent(ev.id)}`, {
      query: { conferenceDataVersion: '1', sendUpdates: notify ? 'all' : 'none' }, body
    });
    return normalizeEvent(j, ev.calendarId);
  }

  /** ドラッグでの時間変更（日時だけ） */
  async moveEvent(ev, { notify, scope } = {}) {
    const { calendarId, id, start, end, allDay } = ev;
    if (ev.recurringEventId && (scope === 'all' || scope === 'following')) return this.updateSeries(ev, {}, scope, { notify, meet: scope === 'following' && !!ev.meetUrl });
    const body = allDay
      ? { start: { date: start.slice(0, 10) }, end: { date: end.slice(0, 10) } }
      : { start: { dateTime: start, timeZone: localTz() }, end: { dateTime: end, timeZone: localTz() } };
    const j = await this.api('PATCH', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`, { query: { sendUpdates: notify ? 'all' : 'none' }, body });
    return normalizeEvent(j, calendarId);
  }

  /** 予定の色だけ変える（colorId 1〜11、null でカレンダーの色） */
  async setEventColor({ calendarId, id, colorId }) {
    const j = await this.api('PATCH', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`, { query: { sendUpdates: 'none' }, body: { colorId: colorId || null } });
    return normalizeEvent(j, calendarId);
  }

  async deleteEvent(ev, { notify, scope } = {}) {
    const { calendarId, id } = ev;
    const su = notify ? 'all' : 'none';
    if (ev.recurringEventId && (scope === 'all' || scope === 'following')) {
      const master = await this.getRaw(calendarId, ev.recurringEventId);
      if (scope === 'all' || isFirstInstance(master, ev)) {
        await this.api('DELETE', evPath(calendarId, master.id), { query: { sendUpdates: su } });
      } else {
        await this.api('PATCH', evPath(calendarId, master.id), { query: { sendUpdates: su }, body: { recurrence: trimRecurrence(master, ev.originalStart) } });
      }
      return true;
    }
    await this.api('DELETE', evPath(calendarId, id), { query: { sendUpdates: su } });
    return true;
  }

  async getRaw(calendarId, id) { return this.api('GET', evPath(calendarId, id)); }

  /** 予定を別のカレンダーへ移す（繰り返しの1回分は移せない） */
  async moveToCalendar({ calendarId, id }, destination) {
    const j = await this.api('POST', `${evPath(calendarId, id)}/move`, { query: { destination, sendUpdates: 'none' } });
    return normalizeEvent(j, destination);
  }

  /**
   * 繰り返し予定の「すべて」「これ以降」への変更。
   * ev は変更後の回（start/end/allDay は新しい値、prevStart は変更前の開始、originalStart はこの回の本来の開始）。
   * body は Google 形式の変更内容（start/end を除く）。
   */
  async updateSeries(ev, body, scope, { notify, meet } = {}) {
    const su = notify ? 'all' : 'none';
    const master = await this.getRaw(ev.calendarId, ev.recurringEventId);
    const dayShift = dayDiff(ev.prevStart, ev.start);
    if (scope === 'all' || isFirstInstance(master, ev)) {
      const times = shiftedTimes(master, ev);
      const patch = { ...body, ...times };
      const rec = shiftByDay(master.recurrence || [], dayShift);
      if (rec.join('\n') !== (master.recurrence || []).join('\n')) patch.recurrence = rec;
      if (meet && !master.hangoutLink && !master.conferenceData) patch.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
      const j = await this.api('PATCH', evPath(ev.calendarId, master.id), { query: { conferenceDataVersion: '1', sendUpdates: su }, body: patch });
      return { ...normalizeEvent(j, ev.calendarId), series: true };
    }
    // これ以降：元の繰り返しをこの回の前で終わらせ、この回から新しい繰り返しを作る
    const before = await this.countBefore(ev.calendarId, master, ev.originalStart);
    const newBody = {
      ...pickSeriesFields(master), ...body,
      start: ev.allDay ? { date: ev.start.slice(0, 10) } : { dateTime: ev.start, timeZone: (master.start && master.start.timeZone) || localTz() },
      end: ev.allDay ? { date: ev.end.slice(0, 10) } : { dateTime: ev.end, timeZone: (master.end && master.end.timeZone) || localTz() },
      recurrence: shiftByDay(continueRecurrence(master.recurrence || [], before), dayShift)
    };
    if (meet) {
      if (master.conferenceData && master.conferenceData.conferenceId) newBody.conferenceData = { conferenceId: master.conferenceData.conferenceId, conferenceSolution: master.conferenceData.conferenceSolution, entryPoints: master.conferenceData.entryPoints };
      else newBody.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    }
    const created = await this.api('POST', `/calendars/${encodeURIComponent(ev.calendarId)}/events`, { query: { conferenceDataVersion: '1', sendUpdates: su }, body: newBody });
    try {
      await this.api('PATCH', evPath(ev.calendarId, master.id), { query: { sendUpdates: su }, body: { recurrence: trimRecurrence(master, ev.originalStart) } });
    } catch (e) {
      await this.api('DELETE', evPath(ev.calendarId, created.id), { query: { sendUpdates: 'none' } }).catch(() => {});
      throw e;
    }
    return { ...normalizeEvent(created, ev.calendarId), series: true };
  }

  /** 繰り返しの、この回より前に何回あったか（COUNT で回数が決まっている繰り返し用） */
  async countBefore(calendarId, master, originalStart) {
    const rule = (master.recurrence || []).find(r => /^RRULE:/.test(r)) || '';
    if (!/COUNT=/.test(rule)) return 0;
    const lim = new Date(new Date(dateOf(originalStart)).getTime() + 2 * 86400000).toISOString();
    let n = 0, pageToken;
    do {
      const j = await this.api('GET', `${evPath(calendarId, master.id)}/instances`, { query: { showDeleted: 'true', timeMax: lim, maxResults: '2500', ...(pageToken ? { pageToken } : {}) } });
      for (const it of j.items || []) if (startMs(it.originalStartTime || it.start) < startMs(originalStart)) n++;
      pageToken = j.nextPageToken;
    } while (pageToken);
    return n;
  }
}

const evPath = (cal, id) => `/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(id)}`;
const dateOf = t => (typeof t === 'string' ? t : (t && (t.dateTime || t.date)) || '');
/** 日付だけ（終日）は UTC の0時として扱う。比較・差分にしか使わないのでこれで足りる */
const startMs = t => { const s = dateOf(t); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T00:00:00Z') : Date.parse(s); };
const dayDiff = (a, b) => (a && b ? Math.round((Date.parse(String(b).slice(0, 10) + 'T00:00:00Z') - Date.parse(String(a).slice(0, 10) + 'T00:00:00Z')) / 86400000) : 0);
const p2 = n => String(n).padStart(2, '0');
const ymdUTC = d => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;

function isFirstInstance(master, ev) {
  return !!master.start && startMs(master.start) === startMs(ev.originalStart);
}

/** 「すべて」：この回で動かした分だけ、繰り返し全体の開始をずらす。長さは新しい長さ */
function shiftedTimes(master, ev) {
  const masterStart = dateOf(master.start);
  const masterAllDay = /^\d{4}-\d{2}-\d{2}$/.test(masterStart);
  const dur = startMs(ev.end) - startMs(ev.start);
  if (ev.allDay) {
    const s = new Date(Date.parse(masterStart.slice(0, 10) + 'T00:00:00Z') + dayDiff(ev.prevStart, ev.start) * 86400000);
    return { start: { date: ymdUTC(s) }, end: { date: ymdUTC(new Date(s.getTime() + Math.max(1, Math.round(dur / 86400000)) * 86400000)) } };
  }
  const tz = (master.start && master.start.timeZone) || localTz();
  if (masterAllDay) {
    // 終日→時間指定：最初の回の日付に、新しい時刻を当てる
    const s = new Date(Date.parse(masterStart + String(ev.start).slice(10)));
    return { start: { dateTime: s.toISOString(), timeZone: tz }, end: { dateTime: new Date(s.getTime() + dur).toISOString(), timeZone: tz } };
  }
  const delta = startMs(ev.start) - startMs(ev.prevStart || ev.start);
  const s = new Date(Date.parse(masterStart) + delta);
  return { start: { dateTime: s.toISOString(), timeZone: tz }, end: { dateTime: new Date(s.getTime() + dur).toISOString(), timeZone: tz } };
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** 曜日をまたいで動かしたとき、毎週の「BYDAY」も同じだけずらす */
function shiftByDay(recurrence, shift) {
  const k = ((shift % 7) + 7) % 7;
  if (!k) return recurrence.slice();
  return recurrence.map(r => {
    if (!/^RRULE:/.test(r) || !/FREQ=WEEKLY/.test(r)) return r;
    return r.replace(/BYDAY=([^;]+)/, (_, v) => 'BYDAY=' + v.split(',').map(d => {
      const m = d.match(/^([+-]?\d*)([A-Z]{2})$/);
      if (!m || DAYS.indexOf(m[2]) < 0) return d;
      return m[1] + DAYS[(DAYS.indexOf(m[2]) + k) % 7];
    }).join(','));
  });
}

/** 元の繰り返しを、この回の直前で終わらせる */
function trimRecurrence(master, originalStart) {
  const os = dateOf(originalStart);
  let until;
  if (/^\d{4}-\d{2}-\d{2}$/.test(os)) {
    const d = new Date(Date.parse(os + 'T00:00:00Z') - 86400000);
    until = `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`;
  } else {
    until = new Date(Date.parse(os) - 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }
  return (master.recurrence || []).map(r => {
    if (!/^RRULE:/.test(r)) return r;
    const parts = r.slice(6).split(';').filter(x => x && !/^(UNTIL|COUNT)=/.test(x));
    return 'RRULE:' + [...parts, `UNTIL=${until}`].join(';');
  });
}

/** 新しい繰り返し：元の決まりを引き継ぐ（回数指定なら残りの回数に、除外日は外す） */
function continueRecurrence(recurrence, before) {
  return recurrence.filter(r => /^RRULE:/.test(r)).map(r => r.replace(/COUNT=(\d+)/, (_, c) => `COUNT=${Math.max(1, Number(c) - before)}`));
}

function pickSeriesFields(m) {
  const out = {};
  for (const k of ['summary', 'location', 'description', 'attendees', 'colorId', 'reminders', 'visibility', 'transparency', 'guestsCanModify', 'guestsCanInviteOthers', 'guestsCanSeeOtherGuests']) if (m[k] !== undefined) out[k] = m[k];
  return out;
}

function localTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo'; } catch (e) { return 'Asia/Tokyo'; }
}

function toGoogle(ev) {
  const body = {
    summary: ev.title || '(タイトルなし)',
    location: ev.location || '',
    description: ev.description || '',
    attendees: (ev.guests || []).filter(Boolean).map(email => ({ email }))
  };
  if ('colorId' in ev) body.colorId = ev.colorId || null; // null = カレンダーの色に戻す
  if (ev.allDay) {
    body.start = { date: ev.start.slice(0, 10) };
    body.end = { date: ev.end.slice(0, 10) };
  } else {
    body.start = { dateTime: ev.start, timeZone: localTz() };
    body.end = { dateTime: ev.end, timeZone: localTz() };
  }
  return body;
}

function normalizeEvent(e, calendarId) {
  const allDay = !!(e.start && e.start.date);
  const meet = e.hangoutLink || (e.conferenceData && (e.conferenceData.entryPoints || []).find(p => p.entryPointType === 'video') || {}).uri || '';
  return {
    id: e.id,
    calendarId,
    title: e.summary || '(タイトルなし)',
    start: allDay ? e.start.date : e.start.dateTime,
    end: allDay ? e.end.date : e.end.dateTime,
    allDay,
    location: e.location || '',
    description: e.description || '',
    guests: (e.attendees || []).filter(a => !a.self).map(a => ({ email: a.email, name: a.displayName || '', status: a.responseStatus || 'needsAction' })),
    organizerSelf: !e.organizer || !!e.organizer.self,
    meetUrl: meet,
    htmlLink: e.htmlLink || '',
    recurring: !!e.recurringEventId,
    recurringEventId: e.recurringEventId || null,
    originalStart: e.originalStartTime ? (e.originalStartTime.dateTime || e.originalStartTime.date) : null,
    colorId: e.colorId || null
  };
}

module.exports = { GoogleCalendar, normalizeEvent, toGoogle, _rec: { trimRecurrence, continueRecurrence, shiftByDay, shiftedTimes, isFirstInstance } };
