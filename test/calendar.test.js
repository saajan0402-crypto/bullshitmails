'use strict';
// Googleカレンダー連携のテスト（偽Googleサーバーを使う）
const fs = require('fs'); const os = require('os'); const path = require('path');
const fake = require('./fake-google');
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };

(async () => {
  const g = await fake.start({
    extraCalendars: [{ id: 'team-cal', summary: '箱庭チーム', backgroundColor: '#E8590C', accessRole: 'writer', timeZone: 'Asia/Tokyo' }],
    seed: [
      // 毎週月曜10時の定例（2027年1月）：親＋1回ずつ
      { id: 'r1', summary: '週次定例', start: { dateTime: '2027-01-04T10:00:00+09:00', timeZone: 'Asia/Tokyo' }, end: { dateTime: '2027-01-04T11:00:00+09:00', timeZone: 'Asia/Tokyo' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10'] },
      ...[4, 11, 18, 25].map(d => ({ id: `r1_202701${String(d).padStart(2, '0')}`, recurringEventId: 'r1', summary: '週次定例',
        originalStartTime: { dateTime: `2027-01-${String(d).padStart(2, '0')}T10:00:00+09:00` },
        start: { dateTime: `2027-01-${String(d).padStart(2, '0')}T10:00:00+09:00` }, end: { dateTime: `2027-01-${String(d).padStart(2, '0')}T11:00:00+09:00` } })),
      { id: 'e1', summary: '定例ミーティング', start: { dateTime: '2026-12-02T10:00:00+09:00' }, end: { dateTime: '2026-12-02T11:00:00+09:00' }, attendees: [{ email: 'misaki@example.com', responseStatus: 'accepted' }] }]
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
  ok(cals.length === 3 && cals[0].primary && cals[0].writable && cals.find(c => c.id === 'team-cal').writable && !cals.find(c => c.id === 'holidays').writable, 'カレンダー一覧（自分・チームは書き込み可、祝日は読み取り専用）');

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

  // ---- 別のカレンダーへ移す ----
  const toMove = await gc.createEvent({ calendarId: 'primary-cal', title: 'チームに移す', start: '2027-02-01T09:00:00+09:00', end: '2027-02-01T10:00:00+09:00' }, { notify: false });
  const movedCal = await gc.updateEvent({ ...toMove, calendarId: 'team-cal', fromCalendarId: 'primary-cal', guests: [] }, { notify: false });
  ok(movedCal.calendarId === 'team-cal' && g.st.events.get('team-cal').has(toMove.id) && !g.st.events.get('primary-cal').has(toMove.id), '予定を別のカレンダー（チーム）へ移す');

  // ---- 繰り返しの予定 ----
  let inst = (await gc.listEvents(['primary-cal'], '2027-01-01T00:00:00+09:00', '2027-02-01T00:00:00+09:00')).filter(e => e.recurringEventId === 'r1');
  ok(inst.length === 4 && inst[1].originalStart === '2027-01-11T10:00:00+09:00', '繰り返しの1回ずつに、親の予定と本来の日時を持つ');
  const i2 = inst.find(e => e.id === 'r1_20270111');
  // この予定のみ
  await gc.updateEvent({ ...i2, guests: [], title: '週次定例（この回だけ）', prevStart: i2.start }, { notify: false, scope: 'this' });
  ok(g.st.log.at(-1).op === 'patch' && g.st.log.at(-1).id === 'r1_20270111', '「この予定のみ」は1回分だけ変更');
  // すべて：30分遅らせて火曜に
  g.st.log.length = 0;
  const all = await gc.updateEvent({ ...i2, guests: [], title: '週次定例', start: '2027-01-12T10:30:00+09:00', end: '2027-01-12T11:30:00+09:00', prevStart: i2.start }, { notify: false, scope: 'all' });
  const pAll = g.st.log.find(x => x.op === 'patch' && x.id === 'r1').body;
  ok(all.series && new Date(pAll.start.dateTime).toISOString() === '2027-01-05T01:30:00.000Z' && pAll.recurrence[0] === 'RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=10',
    `「すべて」は親の予定をずらす（開始 ${pAll.start.dateTime}・${pAll.recurrence[0]}）`);
  // 元に戻す
  g.st.events.get('primary-cal').set('r1', { ...g.st.events.get('primary-cal').get('r1'), start: { dateTime: '2027-01-04T10:00:00+09:00', timeZone: 'Asia/Tokyo' }, end: { dateTime: '2027-01-04T11:00:00+09:00', timeZone: 'Asia/Tokyo' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10'] });
  // これ以降：3回目（1/18）から場所を変える
  g.st.log.length = 0;
  const i3 = inst.find(e => e.id === 'r1_20270118');
  const fol = await gc.updateEvent({ ...i3, guests: ['misaki@example.com'], location: '新しい会議室', prevStart: i3.start }, { notify: true, scope: 'following' });
  const insF = g.st.log.find(x => x.op === 'insert'), patF = g.st.log.find(x => x.op === 'patch' && x.id === 'r1');
  ok(fol.series && insF.body.location === '新しい会議室' && insF.body.recurrence[0] === 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=8' && insF.body.start.dateTime === '2027-01-18T10:00:00+09:00' && insF.sendUpdates === 'all',
    `「これ以降」は新しい繰り返しを作る（${insF.body.recurrence[0]}・残り8回）`);
  ok(patF.body.recurrence[0] === 'RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270118T005959Z', `元の繰り返しはその前で終わらせる（${patF.body.recurrence[0]}）`);
  // 削除：これ以降 → 親を短くする / すべて → 親ごと削除
  g.st.log.length = 0;
  const i4 = inst.find(e => e.id === 'r1_20270125');
  await gc.deleteEvent(i4, { notify: false, scope: 'following' });
  ok(g.st.log.some(x => x.op === 'patch' && x.id === 'r1' && /UNTIL=20270125T005959Z/.test(x.body.recurrence[0])) && !g.st.log.some(x => x.op === 'delete'), '「これ以降を削除」は繰り返しを終わらせる');
  g.st.log.length = 0;
  await gc.deleteEvent(i4, { notify: false, scope: 'all' });
  ok(g.st.log.some(x => x.op === 'delete' && x.id === 'r1'), '「すべて削除」は親の予定を削除');
  const { _rec } = require('../app/core/google');
  ok(_rec.trimRecurrence({ recurrence: ['RRULE:FREQ=DAILY;COUNT=5', 'EXDATE;VALUE=DATE:20270103'] }, '2027-01-03')[0] === 'RRULE:FREQ=DAILY;UNTIL=20270102', '終日の繰り返しは日付で区切る');
  ok(_rec.shiftByDay(['RRULE:FREQ=WEEKLY;BYDAY=MO,WE'], -1)[0] === 'RRULE:FREQ=WEEKLY;BYDAY=SU,TU' && _rec.shiftByDay(['RRULE:FREQ=MONTHLY;BYDAY=1MO'], 1)[0] === 'RRULE:FREQ=MONTHLY;BYDAY=1MO', '曜日をまたいだら毎週の曜日もずらす');
  // ドラッグ（すべて）
  g.st.events.get('primary-cal').set('r1', { id: 'r1', status: 'confirmed', summary: '週次定例', start: { dateTime: '2027-01-04T10:00:00+09:00', timeZone: 'Asia/Tokyo' }, end: { dateTime: '2027-01-04T11:00:00+09:00', timeZone: 'Asia/Tokyo' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] });
  g.st.log.length = 0;
  await gc.moveEvent({ ...i2, start: '2027-01-11T09:00:00+09:00', end: '2027-01-11T10:00:00+09:00', prevStart: i2.start }, { notify: false, scope: 'all' });
  const pd = g.st.log.find(x => x.op === 'patch' && x.id === 'r1').body;
  ok(new Date(pd.start.dateTime).toISOString() === '2027-01-04T00:00:00.000Z' && !pd.recurrence && !pd.summary, 'ドラッグで「すべて」：時間だけずらす');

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
