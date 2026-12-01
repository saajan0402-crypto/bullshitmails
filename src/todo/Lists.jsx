import React, { useState } from "react";
import Sortable, { Handle } from "./Sortable.jsx";
import { PALETTE, projectVars, SCOPE_LABEL } from "./util.js";
import { MOBILE } from "../platform.js";

export default function Settings({ scope, data, status, actions }) {
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState("teal");
  const mine = data.projects.filter((p) => p.scope === scope);
  const noun = scope === "private" ? "リスト" : "案件";

  const add = () => {
    if (!newName.trim()) return;
    actions.addProject(scope, newName.trim(), newColor);
    setNewName("");
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `todo-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="settings">
      <section className="panel">
        <h2>{SCOPE_LABEL[scope]}の{noun}</h2>
        <p className="panel-note">左の色が、ダッシュボード・期限・アーカイブでの見分けに使われます。ハンドルをつかむと並べ替えられます。</p>

        <Sortable
          className="projlist"
          items={mine}
          onReorder={(from, to) => actions.reorderProjects(mine, from, to)}
          renderItem={(p, i, { handleProps, style, dragging }) => {
            const open = data.tasks.filter((t) => t.projectId === p.id && !t.completedAt).length;
            const done = data.tasks.filter((t) => t.projectId === p.id && t.completedAt).length;
            return (
              <li className={`projrow${dragging ? " dragging" : ""}`} style={{ ...projectVars(p.color), ...style }}>
                <div className="projrow-top">
                  <Handle handleProps={handleProps} />
                  <input
                    className="projname"
                    defaultValue={p.name}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== p.name) actions.updateProject(p.id, { name: v });
                    }}
                  />
                  <span className="projstat">
                    未完了 {open} / 完了 {done}
                  </span>
                  <button
                    className="linkbtn danger"
                    onClick={() => {
                      if (confirm(`「${p.name}」を削除します。中のタスクは表示されなくなります。`))
                        actions.deleteProject(p.id);
                    }}
                  >
                    削除
                  </button>
                </div>
                <div className="swatches">
                  {PALETTE.map((c) => (
                    <button
                      key={c.id}
                      className={c.id === p.color ? "sw on" : "sw"}
                      style={{ background: c.accent }}
                      title={c.name}
                      aria-label={c.name}
                      onClick={() => actions.updateProject(p.id, { color: c.id })}
                    />
                  ))}
                </div>
              </li>
            );
          }}
        />

        <div className="addproj">
          <input
            value={newName}
            placeholder={`新しい${noun}名`}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <div className="swatches">
            {PALETTE.map((c) => (
              <button
                key={c.id}
                className={c.id === newColor ? "sw on" : "sw"}
                style={{ background: c.accent }}
                title={c.name}
                aria-label={c.name}
                onClick={() => setNewColor(c.id)}
              />
            ))}
          </div>
          <button className="btn" onClick={add}>
            追加
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>同期</h2>
        <dl className="kv">
          <dt>接続</dt>
          <dd>{status.online ? "オンライン" : "オフライン（閲覧のみ）"}</dd>
          <dt>最終同期</dt>
          <dd>{status.lastSync ? status.lastSync.toLocaleString("ja-JP") : "—"}</dd>
          <dt>受信済みの変更番号</dt>
          <dd>seq {status.seq ?? "—"}</dd>
          <dt>競合したとき</dt>
          <dd>古い内容での上書きは拒否し、最新を取り直します。メモ本文は競合コピーを残します。</dd>
        </dl>
        <div className="btnrow">
          <button className="btn ghost" onClick={actions.pull}>
            今すぐ同期
          </button>
        </div>
      </section>

      {!MOBILE && <section className="panel">
        <h2>データ</h2>
        <div className="btnrow">
          <button className="btn ghost" onClick={exportJson}>
            JSONで書き出す
          </button>
        </div>
        <p className="panel-note">
          完了済みタスクとメモを含む全データを1ファイルに書き出します。定期的に取っておくと安心です。
        </p>
      </section>}
    </div>
  );
}
