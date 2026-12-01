import React, { useEffect, useRef, useState } from "react";

/**
 * 行をその場で編集するフォーム。ダッシュボード・期限・アーカイブで共用します。
 * mode="open"    … 内容と期限を編集
 * mode="archive" … 内容と完了日を編集
 */
export default function TaskEditForm({ task, mode = "open", projects = [], onSave, onCancel, onDelete }) {
  const isArchive = mode === "archive";
  const [title, setTitle] = useState(task.title);
  const [projectId, setProjectId] = useState(task.projectId);
  const [date, setDate] = useState((isArchive ? task.completedAt : task.due) || "");
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const save = () => {
    const t = title.trim();
    if (!t) return; // 空タイトルは保存しない（消したいときは削除ボタン）
    const patch = { title: t };
    // 別のリストへ移動（プライベート⇄ビジネスをまたぐときは範囲も変わる）
    if (projectId && projectId !== task.projectId) {
      const p = projects.find((x) => x.id === projectId);
      if (p) { patch.projectId = p.id; patch.scope = p.scope; }
    }
    if (isArchive) {
      // 完了日を空にはできない。空なら元の日付のまま。
      patch.completedAt = date || task.completedAt;
    } else {
      patch.due = date || null;
    }
    onSave(patch);
  };

  const onKey = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    }
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="taskedit">
      <input
        ref={inputRef}
        className="taskedit-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={onKey}
        placeholder="やること"
      />
      <div className="taskedit-right">
        {projects.length > 1 && (
          <label className="taskedit-date">
            <span>リスト</span>
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="リスト">
              {["private", "business"].map((sc) => {
                const ps = projects.filter((p) => p.scope === sc);
                if (!ps.length) return null;
                return (
                  <optgroup key={sc} label={sc === "private" ? "プライベート" : "ビジネス"}>
                    {ps.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </optgroup>
                );
              })}
            </select>
          </label>
        )}
        <label className="taskedit-date">
          <span>{isArchive ? "完了日" : "期限"}</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} onKeyDown={onKey} />
        </label>
        {!isArchive && date && (
          <button className="linkbtn" onClick={() => setDate("")} title="期限を外す">
            期限なしに
          </button>
        )}
        <button className="btn" onClick={save}>
          保存
        </button>
        <button className="btn ghost" onClick={onCancel}>
          取消
        </button>
        <button
          className="linkbtn danger"
          onClick={() => {
            if (confirm(`「${task.title}」を削除しますか。`)) onDelete();
          }}
        >
          削除
        </button>
      </div>
    </div>
  );
}
