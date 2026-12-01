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
