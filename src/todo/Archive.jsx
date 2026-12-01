import React, { useEffect, useState } from "react";
import TaskEditForm from "./TaskEdit.jsx";
import { projectVars, fmtLong, monthOf, fmtMonth, SCOPE_LABEL } from "./util.js";

export default function Archive({ scope, data, actions }) {
  const [fScope, setFScope] = useState(scope);
  const [fProject, setFProject] = useState("all");
  const [fMonth, setFMonth] = useState("all");
  const [editingId, setEditingId] = useState(null);

  useEffect(() => {
    setFScope(scope);
    setFProject("all");
  }, [scope]);

  const byId = Object.fromEntries(data.projects.map((p) => [p.id, p]));
  const done = data.tasks.filter((t) => t.completedAt);
  const inScope = done.filter((t) => fScope === "all" || t.scope === fScope);
  const months = [...new Set(inScope.map((t) => monthOf(t.completedAt)))].sort().reverse();

  const list = inScope
    .filter((t) => fProject === "all" || t.projectId === fProject)
    .filter((t) => fMonth === "all" || monthOf(t.completedAt) === fMonth)
    .sort((a, b) => (a.completedAt < b.completedAt ? 1 : -1));

  const grouped = list.reduce((acc, t) => {
    (acc[t.completedAt] ||= []).push(t);
    return acc;
  }, {});

  const projOptions = data.projects.filter((p) => fScope === "all" || p.scope === fScope);

  return (
    <div className="archive">
      <div className="filters">
        <div className="filter">
          <span className="filter-l">範囲</span>
          <div className="seg">
            {[
              ["all", "すべて"],
              ["private", "プライベート"],
              ["business", "ビジネス"],
            ].map(([v, l]) => (
              <button
                key={v}
                className={fScope === v ? "on" : ""}
                onClick={() => {
                  setFScope(v);
                  setFProject("all");
                }}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="filter">
          <span className="filter-l">リスト</span>
          <select value={fProject} onChange={(e) => setFProject(e.target.value)}>
            <option value="all">すべて</option>
            {projOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="filter">
          <span className="filter-l">完了月</span>
          <select value={fMonth} onChange={(e) => setFMonth(e.target.value)}>
            <option value="all">すべて</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {fmtMonth(m)}
              </option>
            ))}
          </select>
        </div>
        <span className="filter-count">{list.length}件</span>
      </div>

      {list.length === 0 ? (
        <div className="empty">この条件で完了したタスクはありません。</div>
      ) : (
        Object.entries(grouped).map(([date, items]) => (
          <section key={date} className="daygroup">
            <h2 className="daygroup-h">{fmtLong(date)}</h2>
            <ul className="rows flat">
              {items.map((t) => {
                const p = byId[t.projectId];
                if (editingId === t.id) {
                  return (
                    <li key={t.id} className="row arch editing" style={projectVars(p?.color)}>
                      <TaskEditForm
                        projects={data.projects}
                        task={t}
                        mode="archive"
                        onSave={(patch) => {
                          actions.updateTask(t.id, patch);
                          setEditingId(null);
                        }}
                        onCancel={() => setEditingId(null)}
                        onDelete={() => {
                          actions.deleteTask(t.id);
                          setEditingId(null);
                        }}
                      />
                    </li>
                  );
                }
                return (
                  <li key={t.id} className="row arch" style={projectVars(p?.color)}>
                    <span className="chip">{p?.name || "—"}</span>
                    <button className="row-title edit-target" onClick={() => setEditingId(t.id)} title="クリックして編集">
                      {t.title}
                    </button>
                    <span className="scopetag">{SCOPE_LABEL[t.scope]}</span>
                    <button className="linkbtn" onClick={() => actions.uncompleteTask(t.id)}>
                      戻す
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
