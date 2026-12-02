import React, { useRef, useState } from "react";

/**
 * ポインタイベントで実装しているので、マウスでもタッチでも同じ操作になります。
 * items: [{id, ...}] / onReorder(from, to)
 * renderItem(item, index, { handleProps, pressProps, dragging })
 *   handleProps：つまみ（すぐにドラッグ開始）
 *   pressProps ：行そのもの。スマホは長押しで、PCのマウスは少し動かすとドラッグ開始（タップ・クリックはそのまま）
 */
const LONG_PRESS_MS = 380;
export default function Sortable({ items, onReorder, disabled, tag: Tag = "ul", className, renderItem }) {
  const listRef = useRef(null);
  const [drag, setDrag] = useState(null); // { index, to, dy, h }
  const justDragged = useRef(false);

  const startDrag = (e, index) => {
    if (disabled || items.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    beginDrag(index, e.clientY);
  };

  const beginDrag = (index, startY) => {
    const rows = Array.from(listRef.current.children);
    const rects = rows.map((r) => r.getBoundingClientRect());
    const h = rects[index].height;
    setDrag({ index, to: index, dy: 0, h });

    const move = (ev) => {
      const dy = ev.clientY - startY;
      const centre = rects[index].top + h / 2 + dy;
      let to = index;
      if (dy < 0) {
        for (let i = 0; i < index; i++) {
          if (centre < rects[i].top + rects[i].height / 2) {
            to = i;
            break;
          }
        }
      } else {
        for (let i = rects.length - 1; i > index; i--) {
          if (centre > rects[i].top + rects[i].height / 2) {
            to = i;
            break;
          }
        }
      }
      setDrag((d) => (d ? { ...d, to, dy } : d));
    };

    // ドラッグ中は画面がスクロールしないように（長押しから始めたときのため）
    const noScroll = (ev) => { if (ev.cancelable) ev.preventDefault(); };

    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("touchmove", noScroll);
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 350);
      setDrag((d) => {
        if (d && d.to !== d.index) onReorder(d.index, d.to);
        return null;
      });
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("touchmove", noScroll, { passive: false });
  };

  // 行そのものからのドラッグ：タッチは長押し、マウスは少し動かしたら開始
  const pressStart = (e, index) => {
    if (disabled || items.length < 2) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let timer = null;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
    };
    const mv = (ev) => {
      const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
      if (e.pointerType === "mouse") {
        if (dist > 6) { cleanup(); beginDrag(index, sy); }
      } else if (dist > 8) cleanup(); // 長押しの前に動いた＝スクロール
    };
    if (e.pointerType !== "mouse") {
      timer = setTimeout(() => {
        cleanup();
        if (navigator.vibrate) navigator.vibrate(15);
        beginDrag(index, sy);
      }, LONG_PRESS_MS);
    }
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const offsetFor = (i) => {
    if (!drag) return 0;
    const { index, to, dy, h } = drag;
    if (i === index) return dy;
    if (index < to && i > index && i <= to) return -h;
    if (index > to && i >= to && i < index) return h;
    return 0;
  };

  return (
    <Tag ref={listRef} className={className}>
      {items.map((item, i) => {
        const dragging = drag?.index === i;
        const y = offsetFor(i);
        return (
          <React.Fragment key={item.id}>
            {renderItem(item, i, {
              dragging,
              style: {
                transform: y ? `translateY(${y}px)` : undefined,
                transition: dragging ? "none" : "transform .16s ease",
                zIndex: dragging ? 5 : undefined,
                position: dragging ? "relative" : undefined,
                boxShadow: dragging ? "0 6px 16px rgba(0,0,0,.13)" : undefined,
              },
              pressProps: {
                onPointerDown: (e) => pressStart(e, i),
                onClickCapture: (e) => { if (justDragged.current) { e.preventDefault(); e.stopPropagation(); } },
                onContextMenu: (e) => { if (drag || justDragged.current) e.preventDefault(); },
              },
              handleProps: {
                onPointerDown: (e) => startDrag(e, i),
                style: { touchAction: "none", cursor: disabled ? "default" : "grab" },
                "aria-label": "ドラッグして並べ替え",
                tabIndex: -1,
              },
            })}
          </React.Fragment>
        );
      })}
    </Tag>
  );
}

export function Handle({ handleProps }) {
  return (
    <button className="handle" {...handleProps}>
      <svg viewBox="0 0 12 16" width="12" height="16" aria-hidden="true">
        <circle cx="3.5" cy="3" r="1.3" />
        <circle cx="8.5" cy="3" r="1.3" />
        <circle cx="3.5" cy="8" r="1.3" />
        <circle cx="8.5" cy="8" r="1.3" />
        <circle cx="3.5" cy="13" r="1.3" />
        <circle cx="8.5" cy="13" r="1.3" />
      </svg>
    </button>
  );
}
