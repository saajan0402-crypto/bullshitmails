import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Sortable, { Handle } from "./Sortable.jsx";
import { api } from "./api.js";
import { uid, fmtShort, bySortOrder, imgSrc } from "./util.js";

function useDebounced(fn, ms) {
  const timer = useRef();
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback(
    (...args) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => latest.current(...args), ms);
    },
    [ms]
  );
}

const plain = (m) =>
  m.blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");

export default function Memos({ scope, data, actions }) {
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState("manual"); // manual | updated | title
  const [selId, setSelId] = useState(null);
  const [mobileEdit, setMobileEdit] = useState(false);

  const mine = useMemo(() => data.memos.filter((m) => m.scope === scope), [data.memos, scope]);

  const sortFn = useMemo(() => {
    if (sortMode === "updated") return (a, b) => (a.updatedAt < b.updatedAt ? 1 : -1);
    if (sortMode === "title") return (a, b) => a.title.localeCompare(b.title, "ja");
    return bySortOrder;
  }, [sortMode]);

  const q = query.trim().toLowerCase();
  const matches = (m) => !q || m.title.toLowerCase().includes(q) || plain(m).toLowerCase().includes(q);
  const found = mine.filter(matches);

  const pinned = found.filter((m) => m.pinned).sort(sortFn);
  const rest = found.filter((m) => !m.pinned).sort(sortFn);
  const ordered = [...pinned, ...rest];

  useEffect(() => {
    if (!ordered.find((m) => m.id === selId)) setSelId(ordered[0]?.id ?? null);
  }, [scope, data.memos, q]);

  const sel = mine.find((m) => m.id === selId) || null;
  const dragEnabled = sortMode === "manual" && !q;

  const create = async () => {
    const row = await actions.addMemo(scope);
    if (row) {
      setSelId(row.id);
      setMobileEdit(true);
    }
  };

  const renderRow = (m, i, { handleProps, style, dragging }) => (
    <li style={style} className={dragging ? "dragging" : undefined}>
      <div className={m.id === selId ? "memoitem on" : "memoitem"}>
        {dragEnabled && <Handle handleProps={handleProps} />}
        <button
          className="memoitem-btn"
          onClick={() => {
            setSelId(m.id);
            setMobileEdit(true);
          }}
        >
          <span className="memoitem-t">
            {m.pinned && <span className="pin" aria-hidden="true">◆</span>}
            {m.title || "無題のメモ"}
          </span>
          {q && <span className="memoitem-s">{snippet(plain(m), q)}</span>}
          <span className="memoitem-d">{fmtShort((m.updatedAt || "").slice(0, 10))}</span>
        </button>
      </div>
    </li>
  );

  return (
    <div className={mobileEdit ? "memos editing" : "memos"}>
      <div className="memolist">
        <div className="side-head">
          <h2>メモ</h2>
          <button className="btn" onClick={create}>
            新規
          </button>
        </div>

        <div className="searchbox">
          <input
            type="search"
            value={query}
            placeholder="タイトルと本文を検索"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="seg small full">
          {[
            ["manual", "手動"],
            ["updated", "更新日"],
            ["title", "タイトル"],
          ].map(([v, l]) => (
            <button key={v} className={sortMode === v ? "on" : ""} onClick={() => setSortMode(v)}>
              {l}
            </button>
          ))}
        </div>

        {q && <div className="searchnote">{found.length}件が一致</div>}

        {pinned.length > 0 && (
          <>
            <h3 className="listlabel">ピン留め</h3>
            <Sortable
              className="memoul"
              items={pinned}
              disabled={!dragEnabled}
              onReorder={(from, to) => actions.reorderMemos(pinned, from, to)}
              renderItem={renderRow}
            />
          </>
        )}
        {rest.length > 0 && (
          <>
            {pinned.length > 0 && <h3 className="listlabel">その他</h3>}
            <Sortable
              className="memoul"
              items={rest}
              disabled={!dragEnabled}
              onReorder={(from, to) => actions.reorderMemos(rest, from, to)}
              renderItem={renderRow}
            />
          </>
        )}
        {found.length === 0 && (
          <div className="empty small">{q ? "一致するメモはありません。" : "まだメモがありません。"}</div>
        )}
      </div>

      <div className="memoedit-pane">
        {!sel ? (
          <div className="empty">左からメモを選ぶか、新規で作成してください。</div>
        ) : (
          <Editor
            key={sel.id}
            memo={sel}
            actions={actions}
            onBack={() => setMobileEdit(false)}
            onDeleted={() => setMobileEdit(false)}
          />
        )}
      </div>
    </div>
  );
}

function snippet(text, q) {
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return "";
  const start = Math.max(0, i - 12);
  return (start > 0 ? "…" : "") + text.slice(start, start + 48).replace(/\n/g, " ") + "…";
}

/* ---------------- エディタ ----------------------------------------- */

function Editor({ memo, actions, onBack, onDeleted }) {
  const [title, setTitle] = useState(memo.title);
  const [blocks, setBlocks] = useState(memo.blocks);
  const [state, setState] = useState("saved"); // saved | dirty | saving
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  const push = useDebounced(async (patch) => {
    setState("saving");
    await actions.updateMemo(memo.id, patch);
    setState("saved");
  }, 700);

  const edit = (patch) => {
    setState("dirty");
    push(patch);
  };

  const setBlockText = (id, text) => {
    const next = blocks.map((b) => (b.id === id ? { ...b, text } : b));
    setBlocks(next);
    edit({ blocks: next });
  };

  const addImage = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const src = await api.uploadImage(file);
      const next = [...blocks, { id: uid(), type: "image", src }, { id: uid(), type: "text", text: "" }];
      setBlocks(next);
      setState("saving");
      await actions.updateMemo(memo.id, { blocks: next });
      setState("saved");
    } catch (e) {
      alert(`画像を追加できませんでした: ${e.message}`);
    } finally {
      setUploading(false);
    }
  };

  const removeBlock = (id) => {
    const next = blocks.filter((b) => b.id !== id);
    setBlocks(next);
    edit({ blocks: next });
  };

  return (
    <>
      <div className="editor-bar">
        <button className="backbtn" onClick={onBack}>
          ← 一覧
        </button>
        <input
          className="titleinput"
          value={title}
          placeholder="タイトル"
          onChange={(e) => {
            setTitle(e.target.value);
            edit({ title: e.target.value });
          }}
        />
        <div className="editor-actions">
          <Toggle on={memo.pinned} onClick={() => actions.updateMemo(memo.id, { pinned: !memo.pinned })}>
            ピン留め
          </Toggle>
          <Toggle
            on={memo.onDashboard}
            onClick={() => actions.updateMemo(memo.id, { onDashboard: !memo.onDashboard })}
          >
            ダッシュボードに表示
          </Toggle>
          <button className="btn ghost" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? "アップロード中" : "画像を挿入"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              addImage(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            className="btn ghost danger"
            onClick={() => {
              if (confirm("このメモを削除しますか。")) {
                actions.deleteMemo(memo.id);
                onDeleted();
              }
            }}
          >
            削除
          </button>
        </div>
      </div>

      <div
        className="sheet"
        onPaste={(e) => {
          const f = Array.from(e.clipboardData.files)[0];
          if (f?.type.startsWith("image/")) {
            e.preventDefault();
            addImage(f);
          }
        }}
      >
        {blocks.map((b) =>
          b.type === "text" ? (
            <textarea
              key={b.id}
              className="blocktext"
              value={b.text}
              placeholder="ここに書く（画像は貼り付けでも挿入できます）"
              onChange={(e) => setBlockText(b.id, e.target.value)}
            />
          ) : (
            <figure key={b.id} className="blockimg">
              <img src={imgSrc(b.src)} alt="" />
              <button className="imgx" onClick={() => removeBlock(b.id)}>
                画像を削除
              </button>
            </figure>
          )
        )}
      </div>
      <div className="savedhint">
        {state === "saved" ? `保存済み ${fmtShort((memo.updatedAt || "").slice(0, 10))}` : state === "saving" ? "保存中" : "未保存の変更あり"}
      </div>
    </>
  );
}

function Toggle({ on, onClick, children }) {
  return (
    <button className={on ? "toggle on" : "toggle"} onClick={onClick} aria-pressed={on}>
      <span className="knob" />
      {children}
    </button>
  );
}
