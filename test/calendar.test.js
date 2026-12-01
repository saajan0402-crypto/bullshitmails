'use strict';
// Googleカレンダー連携のテスト（偽Googleサーバーを使う）
const fs = require('fs'); const os = require('os'); const path = require('path');
const fake = require('./fake-google');
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };

(async () => {
  const g = await fake.start({
    seed: [{ id: 'e1', summary: '定例ミーティング', start: { dateTime: '2026-12-02T10:00:00+09:00' }, end: { dateTime: '2026-12-02T11:00:00+09:00' }, attendees: [{ email: 'misaki@example.com', responseStatus: 'accepted' }] }]
  });
  process.env.BSM_GOOGLE_OAUTH = g.base + '/auth';
  process.env.BSM_GOOGLE_TOKEN = g.base + '/token';
  process.env.BSM_GOOGLE_API = g.base + '/calendar/v3';
  const { Store } = require('../app/core/store');
  const { GoogleCalendar } = require('../app/core/google');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsm-g-'));
  const store = new Store(dir);
  const gc = new GoogleCalendar(store, url => { fetch(url).catch(() => {}); }); // ブラウザの代わりに fetch でリダイレクトをたどる

  let err = null;
  try { gc.saveClient('bad-id', 'x'); } catch (e) { err = e.message; }
  ok(err && err.includes('形式'), 'クライアントIDの形式チェック');
  gc.saveClient('123-abc.apps.googleusercontent.com', 'GOCSPX-secret');
  ok(gc.status().configured && !gc.status().connected, 'クライアント登録');
  const raw = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  ok(!raw.includes('GOCSPX-secret'), 'シークレットは平文で保存しない');

  const st = await gc.signIn();
  ok(st.connected && st.email === 'pandy@gmail.com', `Googleでログイン（PKCE）→ ${st.email}`);
  const auth = g.st.log.find(x => x.auth).auth;
  ok(auth.scope.includes('auth/calendar') && auth.code_challenge_method === 'S256' && auth.access_type === 'offline', 'カレンダー権限・PKCE・オフラインアクセスを要求');
  ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('rt-'), '更新トークンも暗号化して保存');

  const cals = await gc.listCalendars();
  ok(cals.length === 2 && cals[0].primary && cals[0].writable && !cals[1].writable, 'カレンダー一覧（自分のカレンダーは書き込み可、祝日は読み取り専用）');

  let evs = await gc.listEvents(cals.map(c => c.id), '2026-11-29T00:00:00+09:00', '2026-12-06T00:00:00+09:00');
  ok(evs.length === 1 && evs[0].title === '定例ミーティング' && evs[0].guests[0].email === 'misaki@example.com', '週の予定を取得');

  const created = await gc.createEvent({ calendarId: 'primary-cal', title: '打ち合わせ', start: '2026-12-03T14:00:00+09:00', end: '2026-12-03T15:00:00+09:00', guests: ['ken@example.co.jp'], meet: true }, { notify: true });
  const ins = g.st.log.find(x => x.op === 'insert');
  ok(created.meetUrl.startsWith('https://meet.google.com/') && ins.sendUpdates === 'all' && ins.conferenceDataVersion === '1', 'Meet付きで作成し、ゲストに招待を送る');

  const quiet = await gc.createEvent({ calendarId: 'primary-cal', title: '作業ブロック', start: '2026-12-04', end: '2026-12-05', allDay: true }, { notify: false });
  ok(quiet.allDay && g.st.log.filter(x => x.op === 'insert')[1].sendUpdates === 'none', '終日予定を通知なしで作成');

  const moved = await gc.moveEvent({ calendarId: 'primary-cal', id: created.id, start: '2026-12-03T16:00:00+09:00', end: '2026-12-03T17:30:00+09:00' }, { notify: false });
  ok(moved.start.startsWith('2026-12-03T16:00') && moved.end.startsWith('2026-12-03T17:30'), 'ドラッグでの時間変更');

  const upd = await gc.updateEvent({ ...moved, title: '打ち合わせ（変更）', guests: ['ken@example.co.jp', 'sakura@client.example'], meet: true }, { notify: true });
  ok(upd.title === '打ち合わせ（変更）' && upd.guests.length === 2 && upd.meetUrl, '予定を編集（ゲスト追加・Meetはそのまま）');

  const colored = await gc.setEventColor({ calendarId: 'primary-cal', id: upd.id, colorId: '5' });
  const reset = await gc.setEventColor({ calendarId: 'primary-cal', id: upd.id, colorId: null });
  ok(colored.colorId === '5' && reset.colorId === null, '予定の色を変更／カレンダーの色に戻す');
  const withColor = await gc.createEvent({ calendarId: 'primary-cal', title: '色つき', start: '2026-12-05T09:00:00+09:00', end: '2026-12-05T10:00:00+09:00', colorId: '11' }, { notify: false });
  ok(withColor.colorId === '11', '作成時に色を指定');

  await gc.deleteEvent({ calendarId: 'primary-cal', id: upd.id }, { notify: true });
  evs = await gc.listEvents(['primary-cal'], '2026-11-29T00:00:00+09:00', '2026-12-06T00:00:00+09:00');
  ok(!evs.some(e => e.id === upd.id) && g.st.log.find(x => x.op === 'delete').sendUpdates === 'all', '予定を削除（キャンセル通知つき）');

  // アクセストークン切れ → 自動で更新
  g.st.access.clear();
  evs = await gc.listEvents(['primary-cal'], '2026-11-29T00:00:00+09:00', '2026-12-06T00:00:00+09:00');
  ok(evs.length === 3, 'アクセストークンが切れても自動で更新して続行');

  // ログインが失効
  g.st.access.clear(); g.st.refresh.clear(); gc.access = null;
  err = null;
  try { await gc.listCalendars(); } catch (e) { err = e.message; }
  ok(err && err.includes('もう一度ログイン') && gc.status().needsReauth, `失効したら再ログインを促す（${err}）`);

  gc.signOut();
  ok(!gc.status().connected, 'ログアウト');
  g.close();
  console.log(process.exitCode ? '\nFAILED' : '\nALL PASSED');
  process.exit();
})().catch(e => { console.error(e); process.exit(1); });
