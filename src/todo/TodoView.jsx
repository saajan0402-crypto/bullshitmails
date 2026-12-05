// BullShit Todo&Memo：Webアプリ版（Cloudflare）と同じデータを、BullShitJobs の画面で扱う
import React, { useEffect, useRef, useState } from 'react';
import { ChecklistLoader } from '../components/Loader.jsx';
import { useStore } from './store.js';
import Dashboard from './Dashboard.jsx';
import DueView from './DueView.jsx';
import Archive from './Archive.jsx';
import Memos from './Memos.jsx';
import Lists from './Lists.jsx';
import Sortable from './Sortable.jsx';
import { PALETTE, accentOf, setTodoBase, SCOPE_LABEL } from './util.js';
import { useBack } from '../back.js';
import { MobileHeader } from '../mobile/Mobile.jsx';

const api = window.bsm;
const TABS = [['dashboard', 'ダッシュボード'], ['due', '期限'], ['archive', 'アーカイブ'], ['memo', 'メモ']];
const M_TABS = [['dashboard', 'ダッシュボード'], ['due', '期限'], ['archive', '完了'], ['memo', 'メモ']];
const load = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* noop */ } };

// ---------- 最初の接続 ----------
// 会社のサーバー（社員ひとりずつ別々）か、自分の Todoメモ Web アプリのどちらかにつなぐ
export function TodoSetup({ settings, onSettings, compact }) {
  const [url, setUrl] = useState((settings.todo && settings.todo.mode !== 'company' && settings.todo.baseUrl) || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [biz, setBiz] = useState(null);
  const [showWeb, setShowWeb] = useState(false);
  useEffect(() => { api.biz.status().then(setBiz).catch(() => setBiz({ connected: false })); }, []);
  const after = async () => onSettings(await api.init().then(d => d.settings));
  async function connect() {
    setBusy(true); setErr('');
    try { await api.todo.connect(url); await after(); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function useCompany() {
    setBusy(true); setErr('');
    try { await api.todo.useCompany(); await after(); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  const web = (
    <>
      <p className="sub">自分の Todoメモ（Webアプリ）のURLを入れると、同じデータをこのアプリでも読み書きできます。</p>
      <div className="field">
        <label htmlFor="td-url">WebアプリのURL</label>
        <input id="td-url" type="url" inputMode="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://todo-memo.〇〇〇.workers.dev"
          onKeyDown={e => { if (e.key === 'Enter') connect(); }} />
        <span className="hint">このURLを知っている人は誰でも中身を見られます。人に教えないでください。</span>
      </div>
      <div><button className="btn-sticker" onClick={connect} disabled={busy || !url.trim()}>{busy ? '確認中…' : 'つなぐ'}</button></div>
    </>
  );
  return (
    <div className={compact ? 'td-setup compact' : 'card td-setup'}>
      {!compact && <div className="dialog-title"><h2>Todo&amp;Memo をつなぐ</h2><span className="marker-sticker">Plug it in.</span></div>}
      {biz && biz.connected ? (
        <>
          <div className="td-company">
            <b>会社のサーバーに自分専用の Todo を作る</b>
            <span>勤怠と同じ会社のサーバーに保存します。社員ひとりずつ別々で、ほかの人（管理者も含む）からは見えません。PCとスマホで同期されます。</span>
            <div><button className="btn-sticker" onClick={useCompany} disabled={busy}>{busy ? 'つないでいます…' : 'この Todo を使う'}</button></div>
          </div>
          {err && <div className="err">{err}</div>}
          {showWeb ? web : <button className="linkish td-alt" onClick={() => setShowWeb(true)}>自分の Todoメモ（Webアプリ）につなぐ場合はこちら</button>}
        </>
      ) : (
        <>
          {biz && <div className="td-company off"><span>会社の Todo を使うには、先に「勤怠」画面で会社のサーバーにつないでください（URLと招待コード）。</span></div>}
          {web}
          {err && <div className="err">{err}</div>}
        </>
      )}
    </div>
  );
}

// ---------- タスクを追加（どのリストに入れるか選べる） ----------
function QuickAdd({ projects, scope, onAdd, onClose, defaultProjectId }) {
  const mine = projects.filter(p => p.scope === scope);
  const [projectId, setProjectId] = useState(defaultProjectId || (mine[0] && mine[0].id) || (projects[0] && projects[0].id) || '');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  useBack(() => { onClose(); return true; });
  const submit = () => {
    const p = projects.find(x => x.id === projectId);
    if (!p || !title.trim()) return;
    onAdd(p, title.trim(), due);
    setTitle(''); setDue('');
  };
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="dialog td-quick" role="dialog" aria-modal="true" aria-label="タスクを追加">
        <div className="dialog-title"><h2>タスクを追加</h2></div>
        <div className="field">
          <label htmlFor="tq-title">やること</label>
          <input id="tq-title" autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submit(); }} placeholder="例：転出届を出す" />
        </div>
        <div className="grid2">
          <div className="field">
            <label htmlFor="tq-list">リスト</label>
            <select id="tq-list" value={projectId} onChange={e => setProjectId(e.target.value)}>
              {['private', 'business'].map(sc => {
                const ps = projects.filter(p => p.scope === sc);
                return ps.length ? <optgroup key={sc} label={SCOPE_LABEL[sc]}>{ps.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup> : null;
              })}
            </select>
          </div>
          <div className="field">
            <label htmlFor="tq-due">期限（なくてもOK）</label>
            <input id="tq-due" type="date" value={due} onChange={e => setDue(e.target.value)} />
          </div>
        </div>
        <div className="dialog-foot">
          <span className="hint" style={{ marginRight: 'auto' }}>Enter で続けて追加できます</span>
          <button className="btn-ghost" onClick={onClose}>閉じる</button>
          <button className="btn-primary" onClick={submit} disabled={!title.trim() || !projectId}>追加</button>
        </div>
      </div>
    </div>
  );
}

function SyncDot({ status }) {
  const text = !status.online ? 'オフライン（閲覧のみ）'
    : status.syncing ? '同期中'
      : status.error ? `同期できません：${status.error}`
        : status.lastSync ? `同期済み ${status.lastSync.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}` : '接続中';
  const tone = !status.online || status.error ? 'off' : status.syncing ? 'busy' : 'ok';
  return <span className="td-sync" title={text}><span className={'td-dot ' + tone} />{text}</span>;
}

// PCの左のリスト：クリックでそのリストへ、ドラッグで並べ替え、右クリックでメニュー
function ListRow({ p, n, over, onTap, onLong, pressProps, style, dragging }) {
  return (
    <button className={'td-listrow' + (dragging ? ' dragging' : '')} style={style} title="ドラッグで並べ替え・右クリックでメニュー"
      onPointerDown={pressProps.onPointerDown} onClickCapture={pressProps.onClickCapture} onClick={onTap}
      onContextMenu={e => { e.preventDefault(); onLong(); }}>
      <span className="td-swatch" style={{ background: accentOf(p.color) }} />
      <span className="td-listname">{p.name}</span>
      {n > 0 && <span className={'td-listn' + (over ? ' over' : '')}>{n}</span>}
    </button>
  );
}

// ---------- 本体 ----------
export default function TodoView({ settings, onSettings, showToast, mobile, theme, onTheme, scope, setScope, tab, setTab }) {
  const baseUrl = settings.todo && settings.todo.baseUrl;
  if (!baseUrl) {
    return (
      <div className={mobile ? 'm-screen td-m' : 'td-main-wrap'}>
        {mobile && <MobileHeader mode="todo" theme={theme} onTheme={onTheme} />}
        <div className={mobile ? 'td-m-setup' : 'td-setup-wrap'}><TodoSetup settings={settings} onSettings={onSettings} compact={mobile} /></div>
      </div>
    );
  }
  return <TodoConnected key={baseUrl} baseUrl={baseUrl} {...{ settings, onSettings, showToast, mobile, theme, onTheme, scope, setScope, tab, setTab }} />;
}

function TodoConnected({ baseUrl, settings, showToast, mobile, theme, onTheme, scope, setScope, tab, setTab }) {
  setTodoBase(baseUrl);
  const { data, status, actions } = useStore(baseUrl);
  const [quick, setQuick] = useState(null);
  const [sheet, setSheet] = useState(null);
  const mainRef = useRef(null);
  useEffect(() => { if (status.message) showToast(status.message); }, [status.message]); // eslint-disable-line react-hooks/exhaustive-deps
  useBack(() => { if (tab !== 'dashboard') { setTab('dashboard'); return true; } return false; }, mobile && tab !== 'dashboard');
  useBack(() => { setSheet(null); return true; }, !!sheet);

  const scopeless = tab === 'due';
  const ink = scopeless ? 'var(--td-neutral)' : scope === 'private' ? 'var(--td-private)' : 'var(--td-business)';
  const T = new Date().toISOString().slice(0, 10);
  const projects = data.projects.filter(p => p.scope === scope);
  const openOf = id => data.tasks.filter(t => t.projectId === id && !t.completedAt);

  const scrollToList = id => {
    setTab('dashboard');
    setTimeout(() => {
      const el = mainRef.current && mainRef.current.querySelector(`[data-project="${CSS.escape(id)}"]`);
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 900); }
    }, 50);
  };
  const addList = () => {
    const noun = scope === 'private' ? 'リスト' : '案件';
    const name = window.prompt(`新しい${noun}の名前`);
    if (name && name.trim()) actions.addProject(scope, name.trim(), PALETTE[(projects.length * 3) % PALETTE.length].id);
  };
  const listMenu = p => setSheet({
    title: p.name,
    items: [
      { label: '名前を変更…', onClick: () => { const v = window.prompt('新しい名前', p.name); if (v && v.trim() && v.trim() !== p.name) actions.updateProject(p.id, { name: v.trim() }); } },
      { label: 'リストを管理（色・並べ替え）', onClick: () => setTab('lists') },
      { label: '削除…', danger: true, onClick: () => { if (window.confirm(`「${p.name}」を削除します。中のタスクは表示されなくなります。`)) actions.deleteProject(p.id); } }
    ]
  });

  // はじめての読み込み（この端末にまだ何もないとき）だけアニメーションを出す
  const firstLoad = !status.booted && !status.error;
  const body = firstLoad ? <div className="td-loading"><ChecklistLoader /></div> : (
    <>
      {tab === 'dashboard' && <Dashboard scope={scope} data={data} actions={actions} onGoMemo={() => setTab('memo')} mobile={mobile} />}
      {tab === 'due' && <DueView data={data} actions={actions} />}
      {tab === 'archive' && <Archive scope={scope} data={data} actions={actions} />}
      {tab === 'memo' && <Memos scope={scope} data={data} actions={actions} />}
      {tab === 'lists' && <Lists scope={scope} data={data} status={status} actions={actions} />}
    </>
  );

  const scopeSwitch = (
    <div className={'td-scope' + (scopeless ? ' off' : '')} role="tablist" aria-label="範囲">
      {[['private', 'プライベート'], ['business', 'ビジネス']].map(([v, l]) => (
        <button key={v} role="tab" aria-selected={scope === v} disabled={scopeless} className={scope === v ? 'on' : ''} onClick={() => setScope(v)}>{l}</button>
      ))}
    </div>
  );

  const quickEl = quick && (
    <QuickAdd projects={data.projects} scope={scope} defaultProjectId={quick.projectId}
      onAdd={(p, title, due) => { actions.addTask(p, title, due); showToast(`「${p.name}」に追加しました`); }}
      onClose={() => setQuick(null)} />
  );
  const sheetEl = sheet && (
    <div className="m-sheet-overlay td-sheet-overlay" onClick={() => setSheet(null)}>
      <div className="m-sheet" onClick={e => e.stopPropagation()}>
        <div className="m-sheet-grip" />
        <div className="m-sheet-title">{sheet.title}</div>
        <div className="m-sheet-items">
          {sheet.items.map((it, i) => (
            <button key={i} className={'m-sheet-item' + (it.danger ? ' danger' : '')} onClick={() => { setSheet(null); it.onClick(); }}>
              <span className="m-sheet-label">{it.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  if (mobile) {
    return (
      <div className="m-screen td td-m" style={{ '--scope-ink': ink }}>
        <MobileHeader mode="todo" theme={theme} onTheme={onTheme}><SyncDot status={status} /></MobileHeader>
        {tab !== 'due' && tab !== 'lists' && <div className="td-m-scope">{scopeSwitch}</div>}
        {tab === 'due' && <div className="td-m-note">期限タブはプライベートとビジネスをまとめて表示</div>}
        <nav className="td-m-tabs" aria-label="表示">
          {M_TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <div className={'td-m-body tab-' + tab} ref={mainRef}>
          {body}
          {tab === 'dashboard' && (
            <>
              <div className="td-m-hint">リストの見出しを長押しして動かすと並べ替えできます</div>
              <div className="td-m-foot">
                <button className="m-chip-btn" onClick={() => setTab('lists')}>リストを管理</button>
                <button className="m-chip-btn" onClick={addList}>＋ リストを追加</button>
              </div>
            </>
          )}
          <div style={{ height: 110 }} />
        </div>
        {(tab === 'dashboard' || tab === 'due') && projects.length + data.projects.length > 0 && (
          <button className="m-fab" onClick={() => setQuick({})}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>タスク
          </button>
        )}
        {quickEl}
        {sheetEl}
      </div>
    );
  }

  return (
    <div className="td td-desktop" style={{ '--scope-ink': ink }}>
      <div className="td-bar">
        {scopeSwitch}
        <nav className="td-tabs" aria-label="表示">
          {TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <div className="spacer" />
        <SyncDot status={status} />
        <button className="icon-btn" aria-label="今すぐ同期" title="今すぐ同期" onClick={actions.pull}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>
        </button>
      </div>
      <div className="td-body">
        <aside className="td-side">
          <button className="btn-primary td-addtask" onClick={() => setQuick({})} disabled={data.projects.length === 0}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>タスクを追加
          </button>
          <div className="nav-label"><span className="tag-sticker">LISTS</span>{scope === 'private' ? 'リスト' : '案件'}</div>
          <Sortable tag="div" className="td-lists" items={projects} onReorder={(from, to) => actions.reorderProjects(projects, from, to)}
            renderItem={(p, i, { pressProps, style, dragging }) => {
              const open = openOf(p.id);
              return <ListRow key={p.id} p={p} n={open.length} over={open.some(t => t.due && t.due < T)} onTap={() => scrollToList(p.id)} onLong={() => listMenu(p)}
                pressProps={pressProps} style={style} dragging={dragging} />;
            }} />
          {projects.length === 0 && <div className="tree-empty">まだありません</div>}
          <button className="nav-add" onClick={addList}>＋ {scope === 'private' ? 'リスト' : '案件'}を追加</button>
          <button className={'td-manage' + (tab === 'lists' ? ' on' : '')} onClick={() => setTab('lists')}>リストを管理・同期の状態</button>
          <div className="spacer" />
          <div className="tree-hint">{settings.todo && settings.todo.mode === 'company' ? '会社のサーバーにある自分専用のデータです（ほかの人からは見えません）。' : 'Webアプリ版と同じデータです。どちらで変えても同期されます。'}リストはドラッグで並べ替え、右クリックでメニュー。</div>
        </aside>
        <section className={'card td-main tab-' + tab} ref={mainRef}>{body}</section>
      </div>
      {quickEl}
      {sheetEl}
    </div>
  );
}
