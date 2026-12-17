'use strict';
// テスト用の「偽Google」：OAuth と Calendar API の必要な部分だけを真似る
const http = require('http');
const crypto = require('crypto');

function start({ email = 'pandy@gmail.com', seed = [], port = 0, refreshTokens = [], extraCalendars = [] } = {}) {
  const st = {
    challenges: new Map(), codes: new Map(), access: new Set(), refresh: new Set(), log: [],
    calendars: [
      { id: 'primary-cal', summary: email, backgroundColor: '#1C7ED6', primary: true, accessRole: 'owner', timeZone: 'Asia/Tokyo' },
      { id: 'holidays', summary: '日本の祝日', backgroundColor: '#2B8A3E', accessRole: 'reader', timeZone: 'Asia/Tokyo' },
      ...extraCalendars
    ],
    events: new Map() // calId -> Map(id -> event)
  };
  st.calendars.forEach(c => st.events.set(c.id, new Map()));
  refreshTokens.forEach(t => st.refresh.add(t));
  for (const e of seed) st.events.get(e.calendarId || 'primary-cal').set(e.id || crypto.randomUUID(), { status: 'confirmed', organizer: { self: true }, ...e, id: e.id || crypto.randomUUID() });

  const b64url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
  const readBody = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => r(d)); });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/auth') {
      const code = 'code-' + crypto.randomBytes(6).toString('hex');
      st.codes.set(code, url.searchParams.get('code_challenge'));
      st.log.push({ auth: Object.fromEntries(url.searchParams) });
      res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}/?code=${code}&state=${url.searchParams.get('state')}` });
      res.end();
      return;
    }
    if (p === '/token' && req.method === 'POST') {
      const f = new URLSearchParams(await readBody(req));
      if (f.get('grant_type') === 'authorization_code') {
        const ch = st.codes.get(f.get('code'));
        if (!ch || b64url(crypto.createHash('sha256').update(f.get('code_verifier')).digest()) !== ch || !f.get('client_secret')) return json(res, 400, { error: 'invalid_grant' });
        st.codes.delete(f.get('code'));
        const at = 'at-' + crypto.randomBytes(6).toString('hex'), rt = 'rt-' + crypto.randomBytes(6).toString('hex');
        st.access.add(at); st.refresh.add(rt);
        const idt = ['x', b64url(Buffer.from(JSON.stringify({ email }))), 'y'].join('.');
        return json(res, 200, { access_token: at, refresh_token: rt, expires_in: 3600, id_token: idt });
      }
      if (f.get('grant_type') === 'refresh_token') {
        if (!st.refresh.has(f.get('refresh_token'))) return json(res, 400, { error: 'invalid_grant' });
        const at = 'at-' + crypto.randomBytes(6).toString('hex');
        st.access.add(at);
        return json(res, 200, { access_token: at, expires_in: 3600 });
      }
    }
    if (!p.startsWith('/calendar/v3')) return json(res, 404, {});
    const tok = (req.headers.authorization || '').replace('Bearer ', '');
    if (!st.access.has(tok)) return json(res, 401, { error: { message: 'unauthorized' } });
    const api = p.slice('/calendar/v3'.length);
    if (api === '/users/me/calendarList') return json(res, 200, { items: st.calendars });
    const m = api.match(/^\/calendars\/([^/]+)\/events(?:\/([^/]+))?(?:\/(instances|move))?$/);
    if (!m) return json(res, 404, {});
    const cal = st.events.get(decodeURIComponent(m[1]));
    if (!cal) return json(res, 404, { error: { message: 'no calendar' } });
    const id = m[2] && decodeURIComponent(m[2]);
    const sendUpdates = url.searchParams.get('sendUpdates');
    const conf = body => {
      if (body.conferenceData && body.conferenceData.createRequest) { body.hangoutLink = 'https://meet.google.com/abc-defg-hij'; body.conferenceData = { entryPoints: [{ entryPointType: 'video', uri: body.hangoutLink }] }; }
      if (body.conferenceData === null) { delete body.hangoutLink; delete body.conferenceData; }
      return body;
    };
    if (req.method === 'GET' && !id) {
      const tmin = new Date(url.searchParams.get('timeMin')), tmax = new Date(url.searchParams.get('timeMax'));
      const items = [...cal.values()].filter(e => !e.recurrence).filter(e => {
        const s = new Date(e.start.dateTime || e.start.date), en = new Date(e.end.dateTime || e.end.date);
        return en > tmin && s < tmax;
      });
      return json(res, 200, { items });
    }
    if (m[3] && !cal.has(id)) return json(res, 404, { error: { message: 'not found' } });
    if (m[3] === 'instances') return json(res, 200, { items: [...cal.values()].filter(e => e.recurringEventId === id) });
    if (m[3] === 'move' && req.method === 'POST') {
      const dest = st.events.get(url.searchParams.get('destination'));
      if (!dest) return json(res, 404, { error: { message: 'no destination' } });
      const ev = cal.get(id); cal.delete(id); dest.set(id, ev);
      st.log.push({ op: 'move', id, destination: url.searchParams.get('destination') });
      return json(res, 200, ev);
    }
    const body = req.method === 'POST' || req.method === 'PATCH' ? JSON.parse(await readBody(req) || '{}') : null;
    if (req.method === 'POST') {
      const ev = conf({ ...body, id: 'ev-' + crypto.randomBytes(4).toString('hex'), status: 'confirmed', organizer: { self: true }, htmlLink: 'https://calendar.google.com/x' });
      cal.set(ev.id, ev);
      st.log.push({ op: 'insert', id: ev.id, sendUpdates, conferenceDataVersion: url.searchParams.get('conferenceDataVersion'), body });
      return json(res, 200, ev);
    }
    if (!cal.has(id)) return json(res, 404, { error: { message: 'not found' } });
    if (req.method === 'GET') return json(res, 200, cal.get(id));
    if (req.method === 'PATCH') {
      const ev = conf({ ...cal.get(id), ...body });
      if (body.colorId === null) delete ev.colorId;
      cal.set(id, ev);
      st.log.push({ op: 'patch', id, sendUpdates, body });
      return json(res, 200, ev);
    }
    if (req.method === 'DELETE') { cal.delete(id); st.log.push({ op: 'delete', id, sendUpdates }); res.writeHead(204); res.end(); return; }
    json(res, 405, {});
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => {
    const port = server.address().port;
    r({ st, port, base: `http://127.0.0.1:${port}`, close: () => server.close() });
  }));
}

module.exports = { start };

// 単体で起動：node test/fake-google.js 4555  （画面テスト用。今週の予定を入れておく）
if (require.main === module) {
  const day = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
  const at = (n, h, m = 0) => { const d = day(n); d.setHours(h, m); const off = -d.getTimezoneOffset(); const p = x => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`; };
  const ymd = n => { const d = day(n); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const rec = [0, 7, 14].map(n => ({ id: `r1_${ymd(n).replace(/-/g, '')}`, recurringEventId: 'r1', summary: '週次定例（繰り返し）',
    originalStartTime: { dateTime: at(n, 15) }, start: { dateTime: at(n, 15) }, end: { dateTime: at(n, 16) } }));
  start({ port: Number(process.argv[2] || 4555), refreshTokens: ['rt-seed'],
    extraCalendars: [{ id: 'team-cal', summary: '箱庭チーム', backgroundColor: '#E8590C', accessRole: 'writer', timeZone: 'Asia/Tokyo' },
      { id: 'anoma-cal', summary: 'Anomasala 撮影', backgroundColor: '#7048E8', accessRole: 'owner', timeZone: 'Asia/Tokyo' }],
    seed: [
    { id: 'r1', summary: '週次定例（繰り返し）', start: { dateTime: at(0, 15), timeZone: 'Asia/Tokyo' }, end: { dateTime: at(0, 16), timeZone: 'Asia/Tokyo' }, recurrence: ['RRULE:FREQ=WEEKLY'] },
    ...rec,
    { id: 'e1', summary: '定例ミーティング', start: { dateTime: at(0, 10) }, end: { dateTime: at(0, 11) }, attendees: [{ email: 'misaki@example.com', responseStatus: 'accepted' }, { email: 'ken@example.co.jp', responseStatus: 'needsAction' }], hangoutLink: 'https://meet.google.com/abc-defg-hij' },
    { id: 'e2', summary: 'デザインレビュー', start: { dateTime: at(0, 10, 30) }, end: { dateTime: at(0, 12) }, location: '3F 会議室' },
    { id: 'e3', summary: '打ち合わせ（A社）', start: { dateTime: at(1, 14) }, end: { dateTime: at(1, 15, 30) }, location: 'https://zoom.example/j/123456',
      description: '資料は<a href="https://docs.example.com/share/abc">共有ドキュメント</a>にあります。<br>議事録：https://notes.example.com/a-sha（追記OK）<br><script>alert(1)</script>当日はよろしくお願いします。' },
    { id: 'e4', summary: '出張（大阪）', start: { date: ymd(2) }, end: { date: ymd(3) } },
    { id: 'e5', summary: 'ランチ', start: { dateTime: at(-1, 12) }, end: { dateTime: at(-1, 13) } },
    { id: 'e6', summary: '請求書の締め', start: { dateTime: at(3, 17) }, end: { dateTime: at(3, 17, 30) } },
    { id: 'h1', calendarId: 'holidays', summary: '会社の記念日', start: { date: ymd(4) }, end: { date: ymd(5) }, organizer: { self: false } }
  ] }).then(g => console.log('fake google on', g.base));
}
