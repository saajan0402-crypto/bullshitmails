import React, { useState } from "react";
import TaskEditForm from "./TaskEdit.jsx";
import { projectVars, today, addDays, fmtShort, fmtLong, SCOPE_LABEL } from "./util.js";

/* プライベートとビジネスを一緒に出すタブ。
   混ざって読みづらくならないよう、時間帯で区切ってから日付順に並べます。
   期限のないタスクはここには出しません（それはダッシュボードの仕事）。 */

const BUCKETS = [
  { id: "overdue", label: "期限切れ", tone: "over" },
  { id: "today", label: "今日", tone: "now" },
  { id: "tomorrow", label: "明日", tone: "" },
  { id: "week", label: "今週中", tone: "" },
  { id: "later", label: "それ以降", tone: "" },
];

function bucketOf(due, T) {
  if (due < T) return "overdue";
  if (due === T) return "today";
  if (due === addDays(1)) return "tomorrow";
  if (due <= addDays(7)) return "week";
  return "later";
}

export default function DueView({ data, actions }) {
  const [filter, setFilter] = useState("all"); // all | private | business
  const [completing, setCompleting] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const T = today();

  const byId = Object.fromEntries(data.projects.map((p) => [p.id, p]));
  const items = data.tasks
    .filter((t) => !t.completedAt && t.due)
    .filter((t) => filter === "all" || t.scope === filter)
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.sortOrder - b.sortOrder));

  const complete = (id) => {
    setCompleting((c) => [...c, id]);
    setTimeout(() => {
      actions.completeTask(id);
      setCompleting((c) => c.filter((x) => x !== id));
    }, 340);
  };

  const groups = BUCKETS.map((b) => ({ ...b, items: items.filter((t) => bucketOf(t.due, T) === b.id) })).filter(
    (g) => g.items.length > 0
  );

  return (
    <div className="dueview">
      <div className="filters">
        <div className="filter">
          <span className="filter-l">範囲</span>
          <div className="seg">
            {[
              ["all", "両方"],
              ["private", "プライベート"],
              ["business", "ビジネス"],
            ].map(([v, l]) => (
              <button key={v} className={filter === v ? "on" : ""} onClick={() => setFilter(v)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        <span className="filter-count">{items.length}件</span>
      </div>

      {groups.length === 0 ? (
        <div className="empty">期限つきの未完了タスクはありません。</div>
      ) : (
        groups.map((g) => (
          <section key={g.id} className={`bucket ${g.tone}`}>
            <h2 className="bucket-h">
              <span className="bucket-l">{g.label}</span>
              <span className="bucket-n">{g.items.length}</span>
            </h2>
            <ul className="rows flat">
              {g.items.map((t) => {
                const p = byId[t.projectId];
                if (editingId === t.id) {
                  return (
                    <li key={t.id} className="row due-row editing" style={projectVars(p?.color)}>
                      <TaskEditForm
                        projects={data.projects}
                        task={t}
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
                  <li
                    key={t.id}
                    className={`row due-row${completing.includes(t.id) ? " done" : ""}`}
                    style={projectVars(p?.color)}
                  >
                    <button className="check" aria-label={`${t.title} を完了`} onClick={() => complete(t.id)}>
                      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                        <path d="M5 10.5l3.2 3.2L15 7" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <button className="row-title edit-target" onClick={() => setEditingId(t.id)} title="クリックして編集">
                      {t.title}
                    </button>
                    <span className="chip">{p?.name || "—"}</span>
                    <span className="scopetag">{SCOPE_LABEL[t.scope]}</span>
                    <button
                      className={`due edit-target ${g.id === "overdue" ? "over" : ""}`}
                      onClick={() => setEditingId(t.id)}
                      title={`${fmtLong(t.due)} — クリックして変更`}
                    >
                      {fmtShort(t.due)}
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
