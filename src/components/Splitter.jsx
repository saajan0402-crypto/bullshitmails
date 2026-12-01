import React, { useRef } from 'react';

// カラムの間の仕切り。ドラッグ・矢印キーで幅を変え、ダブルクリックで元に戻す
export default function Splitter({ label, value, min, max, onChange, onReset }) {
  const start = useRef(null);

  const onPointerDown = e => {
    e.preventDefault();
    start.current = { x: e.clientX, v: value };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
    document.body.classList.add('resizing');
  };
  const onPointerMove = e => {
    if (!start.current) return;
    const next = Math.round(Math.min(max, Math.max(min, start.current.v + e.clientX - start.current.x)));
    onChange(next);
  };
  const onPointerUp = e => {
    start.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
    document.body.classList.remove('resizing');
  };
  const onKeyDown = e => {
    const step = e.shiftKey ? 40 : 10;
    if (e.key === 'ArrowLeft') { e.preventDefault(); onChange(Math.max(min, value - step)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); onChange(Math.min(max, value + step)); }
  };

  return (
    <div
      className="splitter" role="separator" aria-orientation="vertical" aria-label={label}
      aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
      title="ドラッグで幅を変更（ダブルクリックで元に戻す）"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onDoubleClick={onReset} onKeyDown={onKeyDown}
    >
      <span />
    </div>
  );
}
