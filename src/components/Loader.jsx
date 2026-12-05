import React, { useEffect, useState } from 'react';

/** busy が 0.3 秒以上続いたときだけ true になる（一瞬で終わる処理ではチラつかせない） */
export function useDelayed(busy, ms = 300) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!busy) { setShow(false); return; }
    const t = setTimeout(() => setShow(true), ms);
    return () => clearTimeout(t);
  }, [busy, ms]);
  return show;
}

/** メールをもぐもぐ食べるブルドッグ */
export default function BulldogLoader({ label = 'メールをもぐもぐ中…', small = false }) {
  return (
    <div className={'bulldog' + (small ? ' small' : '')} role="status" aria-live="polite">
      <svg viewBox="0 0 150 100" width={small ? 120 : 176} height={small ? 80 : 117} aria-hidden="true">
        {/* 首と胴 */}
        <path d="M26 50 C22 66 22 84 30 96 L80 96 C84 84 82 68 76 56 Z" fill="#E8C79C" stroke="#16181B" strokeWidth="2.6" strokeLinejoin="round" />
        {/* トゲトゲの首輪 */}
        <path d="M25 80 C42 85 62 85 81 80" fill="none" stroke="#16181B" strokeWidth="7" strokeLinecap="round" />
        <path d="M33 77 l3 -7 l3 7 Z M48 79 l3 -7 l3 7 Z M63 78 l3 -7 l3 7 Z" fill="#FFE135" stroke="#16181B" strokeWidth="1.6" strokeLinejoin="round" />
        {/* 口の中（あごが開くと見える） */}
        <path d="M40 52 L88 52 L84 60 L44 60 Z" fill="#5A1E1E" />
        {/* 頭 */}
        <path d="M18 34 C18 16 33 8 51 8 C69 8 82 17 84 32 L86 47 C86 52 82 54 76 54 L28 54 C21 54 18 46 18 34 Z" fill="#E8C79C" stroke="#16181B" strokeWidth="2.6" strokeLinejoin="round" />
        {/* 耳 */}
        <path d="M27 17 C19 7 10 12 14 25 C19 24 24 21 27 17 Z" fill="#7A5A3A" stroke="#16181B" strokeWidth="2.4" strokeLinejoin="round" />
        {/* しわ */}
        <path d="M46 17 q7 -4 14 0 M48 23 q6 -3 12 0" fill="none" stroke="#16181B" strokeWidth="2" strokeLinecap="round" />
        {/* 目 */}
        <circle cx="64" cy="28" r="3.4" fill="#16181B" />
        <circle cx="65.2" cy="26.8" r="1" fill="#fff" />
        {/* 鼻まわり */}
        <path d="M66 37 C72 32 82 32 87 38 C87 45 80 49 72 48 C68 47 65 43 66 37 Z" fill="#F4E2C6" stroke="#16181B" strokeWidth="2.4" />
        <ellipse cx="85" cy="35.5" rx="5" ry="3.8" fill="#16181B" />
        {/* 下あご（ここが動く） */}
        <g className="bd-jaw">
          <path d="M36 52 L84 52 C88 52 90 56 88 61 C84 68 68 70 54 68 C43 66 36 61 36 52 Z" fill="#E8C79C" stroke="#16181B" strokeWidth="2.6" strokeLinejoin="round" />
          <path d="M76 52 l3.2 -7 l3.2 7 Z M83.5 52.5 l2.6 -5.5 l2.6 5.5 Z" fill="#fff" stroke="#16181B" strokeWidth="1.5" strokeLinejoin="round" />
        </g>
        {/* たれたほっぺ */}
        <path d="M54 44 C60 42 70 44 74 50 C74 56 66 58 58 56 C54 54 52 48 54 44 Z" fill="#E8C79C" stroke="#16181B" strokeWidth="2.4" strokeLinejoin="round" />
        {/* 食べられるメール */}
        <g className="bd-mail">
          <rect x="0" y="0" width="32" height="21" rx="2" fill="#FFE135" stroke="#16181B" strokeWidth="2.4" />
          <path d="M1.5 2 L16 12.5 L30.5 2" fill="none" stroke="#16181B" strokeWidth="2.4" strokeLinejoin="round" />
        </g>
        {/* 紙くず */}
        <g className="bd-crumbs" fill="#FFE135" stroke="#16181B" strokeWidth="1.2">
          <rect x="92" y="56" width="5" height="4" transform="rotate(20 94 58)" />
          <rect x="99" y="48" width="4" height="4" transform="rotate(-15 101 50)" />
        </g>
      </svg>
      <span className="bulldog-label">{label}</span>
    </div>
  );
}

/** カレンダー用：手帳にペンで予定を書き込んでいるアニメーション */
export function NotebookLoader({ label = '予定を書き込み中…', small = false }) {
  return (
    <div className={'bulldog notebook' + (small ? ' small' : '')} role="status" aria-live="polite">
      <svg viewBox="0 0 160 112" width={small ? 120 : 176} height={small ? 84 : 123} aria-hidden="true">
        {/* 手帳の表紙（後ろ） */}
        <rect x="20" y="16" width="112" height="86" rx="6" fill="#FFE135" stroke="#16181B" strokeWidth="2.6" transform="rotate(-4 76 59)" />
        {/* ページ */}
        <g transform="rotate(-4 76 59)">
          <rect x="26" y="20" width="100" height="78" rx="4" fill="#FFFDF5" stroke="#16181B" strokeWidth="2.4" />
          {/* 罫線 */}
          <path d="M34 42 H118 M34 58 H118 M34 74 H118 M34 90 H96" stroke="#E4E0D2" strokeWidth="1.4" />
          {/* 日付の見出し */}
          <rect x="34" y="27" width="22" height="9" rx="2" fill="#16181B" />
          <path d="M60 31.5 H86" stroke="#16181B" strokeWidth="2.2" strokeLinecap="round" />
          {/* 書かれていく文字（波線） */}
          <path className="nb-line nb-l1" d="M36 50 q4 -6 8 0 t8 0 t8 0 t8 0 t8 0 t8 0 t8 0" fill="none" stroke="#16181B" strokeWidth="2.2" strokeLinecap="round" />
          <path className="nb-line nb-l2" d="M36 66 q4 -6 8 0 t8 0 t8 0 t8 0 t8 0" fill="none" stroke="#16181B" strokeWidth="2.2" strokeLinecap="round" />
          <path className="nb-line nb-l3" d="M36 82 q4 -6 8 0 t8 0 t8 0 t8 0 t8 0 t8 0" fill="none" stroke="#16181B" strokeWidth="2.2" strokeLinecap="round" />
          {/* 丸をつけた予定 */}
          <ellipse className="nb-circle" cx="104" cy="66" rx="9" ry="6" fill="none" stroke="#E03131" strokeWidth="2" />
        </g>
        {/* リング */}
        <g fill="none" stroke="#16181B" strokeWidth="2.4" strokeLinecap="round" transform="rotate(-4 76 59)">
          <path d="M40 14 v10 M56 14 v10 M72 14 v10 M88 14 v10 M104 14 v10" />
        </g>
        {/* ペン */}
        <g className="nb-pen">
          <g transform="rotate(35)">
            <path d="M0 0 L-4 -10 L4 -10 Z" fill="#F4E2C6" stroke="#16181B" strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M-1.4 -4 L0 0 L1.4 -4 Z" fill="#16181B" />
            <rect x="-4" y="-38" width="8" height="28" rx="1.5" fill="#16181B" />
            <rect x="-4" y="-30" width="8" height="5" fill="#FFE135" />
          </g>
        </g>
      </svg>
      <span className="bulldog-label">{label}</span>
    </div>
  );
}

const INK = '#16181B', Y = '#FFE135', PAPER = '#FFFDF5';

/** Todo&Memo 用：鉛筆でチェックリストを順番にチェックしていく */
export function ChecklistLoader({ label = 'やることを整理中…', small = false }) {
  const rows = [34, 56, 78];
  return (
    <div className={'bulldog checklist' + (small ? ' small' : '')} role="status" aria-live="polite">
      <svg viewBox="0 0 160 112" width={small ? 120 : 176} height={small ? 84 : 123} aria-hidden="true">
        <g transform="rotate(-3 80 56)">
          <rect x="34" y="10" width="92" height="94" rx="5" fill={PAPER} stroke={INK} strokeWidth="2.6" />
          {/* マスキングテープ */}
          <rect x="62" y="4" width="36" height="12" rx="1.5" fill={Y} stroke={INK} strokeWidth="1.8" opacity="0.95" transform="rotate(4 80 10)" />
          {rows.map((y, i) => (
            <g key={y}>
              <rect x="44" y={y - 6} width="13" height="13" rx="2.5" fill="#fff" stroke={INK} strokeWidth="2.2" />
              <path d={`M64 ${y + 0.5} H${i === 1 ? 104 : 114}`} stroke="#D6D1C2" strokeWidth="3.4" strokeLinecap="round" />
              <path className={`ck-mark ck-${i + 1}`} d={`M46.5 ${y} l3.6 4 l7.4 -9.5`} fill="none" stroke="#2B8A3E" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              <path className={`ck-strike ck-s${i + 1}`} d={`M62 ${y + 0.5} H${i === 1 ? 106 : 116}`} stroke={INK} strokeWidth="2" strokeLinecap="round" />
            </g>
          ))}
        </g>
        {/* 鉛筆 */}
        <g className="ck-pen">
          <g transform="rotate(32)">
            <path d="M0 0 L-4 -10 L4 -10 Z" fill="#F4E2C6" stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M-1.4 -4 L0 0 L1.4 -4 Z" fill={INK} />
            <rect x="-4" y="-36" width="8" height="26" rx="1" fill={Y} stroke={INK} strokeWidth="1.8" />
            <rect x="-4" y="-42" width="8" height="6" rx="1.5" fill="#F08C8C" stroke={INK} strokeWidth="1.8" />
          </g>
        </g>
      </svg>
      <span className="bulldog-label">{label}</span>
    </div>
  );
}

/** 勤怠用：タイムカードをタイムレコーダーに差し込んで「ガチャン」 */
export function TimecardLoader({ label = '勤怠を読み込み中…', small = false }) {
  return (
    <div className={'bulldog timecard' + (small ? ' small' : '')} role="status" aria-live="polite">
      <svg viewBox="0 -8 160 124" width={small ? 120 : 176} height={small ? 93 : 136} aria-hidden="true">
        {/* タイムカード（差し込まれて戻ってくる） */}
        <g className="tc-card">
          <rect x="64" y="-2" width="32" height="44" rx="2.5" fill={PAPER} stroke={INK} strokeWidth="2.2" />
          <rect x="68" y="3" width="24" height="5" rx="1" fill={INK} />
          <path d="M68 14 H92 M68 20 H92 M68 26 H92 M68 32 H92" stroke="#D6D1C2" strokeWidth="1.6" />
          <rect className="tc-mark" x="80" y="24.5" width="11" height="5" rx="1" fill="#E03131" />
        </g>
        {/* 本体（カードの下半分を隠す） */}
        <rect x="36" y="38" width="88" height="72" rx="10" fill={Y} stroke={INK} strokeWidth="2.6" />
        <rect x="58" y="34" width="44" height="9" rx="3" fill={INK} />
        {/* ガチャン */}
        <g className="tc-burst" stroke={INK} strokeWidth="2.4" strokeLinecap="round">
          <path d="M52 30 l-7 -6 M50 38 l-9 0 M108 30 l7 -6 M110 38 l9 0" />
        </g>
        {/* 時計 */}
        <circle cx="80" cy="76" r="22" fill={PAPER} stroke={INK} strokeWidth="2.6" />
        <g stroke={INK} strokeWidth="2" strokeLinecap="round">
          <path d="M80 58 v4 M80 90 v4 M62 76 h4 M94 76 h4" />
        </g>
        <path d="M80 76 L71 70" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <path className="tc-min" d="M80 76 L80 61" stroke="#E03131" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="80" cy="76" r="2.6" fill={INK} />
        {/* 脚 */}
        <path d="M48 110 v4 M112 110 v4" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      </svg>
      <span className="bulldog-label">{label}</span>
    </div>
  );
}

/** 案件用：グラフの棒が伸びて、右肩上がりの線が引かれる */
export function ChartLoader({ label = '案件を集計中…', small = false }) {
  const bars = [[34, 26], [58, 38], [82, 32], [106, 54]];
  return (
    <div className={'bulldog chartld' + (small ? ' small' : '')} role="status" aria-live="polite">
      <svg viewBox="0 0 160 112" width={small ? 120 : 176} height={small ? 84 : 123} aria-hidden="true">
        <rect x="16" y="10" width="128" height="92" rx="6" fill={PAPER} stroke={INK} strokeWidth="2.6" transform="rotate(-2 80 56)" />
        <g transform="rotate(-2 80 56)">
          <path d="M28 90 H134" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M28 70 H134 M28 50 H134 M28 30 H134" stroke="#E4E0D2" strokeWidth="1.2" />
          {bars.map(([x, h], i) => (
            <rect key={x} className={`ch-bar ch-b${i + 1}`} x={x} y={90 - h} width="16" height={h} rx="2"
              fill={i % 2 ? Y : INK} stroke={INK} strokeWidth="2" />
          ))}
          <path className="ch-line" d="M42 58 L66 46 L90 50 L114 28" fill="none" stroke="#2B8A3E" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <path className="ch-arrow" d="M105 26 L116 26 L114 37" fill="none" stroke="#2B8A3E" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        {/* はねる¥コイン */}
        <g className="ch-coin">
          <circle cx="132" cy="22" r="9" fill={Y} stroke={INK} strokeWidth="2.2" />
          <text x="132" y="26.5" textAnchor="middle" fontSize="12" fontWeight="800" fill={INK} fontFamily="sans-serif">¥</text>
        </g>
      </svg>
      <span className="bulldog-label">{label}</span>
    </div>
  );
}
