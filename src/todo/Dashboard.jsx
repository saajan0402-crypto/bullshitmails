import React, { useState } from "react";
import Sortable, { Handle } from "./Sortable.jsx";
import TaskEditForm from "./TaskEdit.jsx";
import { projectVars, fmtLong, fmtShort, today, bySortOrder, imgSrc } from "./util.js";

export default function Dashboard({ scope, data, actions, onGoMemo, mobile }) {
  const [sortMode, setSortMode] = useState("manual"); // manual | due
  const [completing, setCompleting] = useState([]);
  const T = today();

  const projects = data.projects.filter((p) => p.scope === scope);
  const open = data.tasks.filter((t) => t.scope === scope && !t.completedAt);
  const overdue = open.filter((t) => t.due && t.due < T);
  const dueToday = open.filter((t) => t.due === T);
  const pinned = data.memos
    .filter((m) => m.onDashboard && m.scope === scope)
    .sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : a.sortOrder - b.sortOrder));

  const complete = (id) => {
    setCompleting((c) => [...c, id]);
    setTimeout(() => {
      actions.completeTask(id);
      setCompleting((c) => c.filter((x) => x !== id));
    }, 340);
  };

  return (
    <div className="dash">
      <section className="col-main">
        <div className="daybar">
          <div className="daybar-date">{fmtLong(T)}</div>
          <div className="daybar-stats">
            {overdue.length > 0 && (
              <span className="stat over">
                <b>{overdue.length}</b> 期限切れ
              </span>
            )}
            {dueToday.length > 0 && (
              <span className="stat">
                <b>{dueToday.length}</b> 今日まで
              </span>
            )}
            <span className="stat quiet">
              <b>{open.length}</b> 未完了
            </span>
          </div>
          <div className="seg small">
            <button className={sortMode === "manual" ? "on" : ""} onClick={() => setSortMode("manual")}>
              手動
            </button>
            <button className={sortMode === "due" ? "on" : ""} onClick={() => setSortMode("due")}>
              期限順
            </button>
          </div>
        </div>

        {projects.length === 0 ? (
          <div className="empty">
            まだリストがありません。「＋ {scope === "private" ? "リスト" : "案件"}を追加」から最初の1つを作ってください。
          </div>
        ) : mobile ? (
          // スマホ：リストの見出しを長押しして上下に動かすと並べ替え
          <Sortable tag="div" className="td-groups" items={projects} onReorder={(from, to) => actions.reorderProjects(projects, from, to)}
            renderItem={(p, i, drag) => (
              <ProjectGroup
                key={p.id}
                project={p}
                tasks={open.filter((t) => t.projectId === p.id)}
                sortMode={sortMode}
                completing={completing}
                onComplete={complete}
                actions={actions}
                allProjects={data.projects}
                T={T}
                drag={drag}
              />
            )} />
        ) : (
          projects.map((p) => (
            <ProjectGroup
              key={p.id}
              project={p}
              tasks={open.filter((t) => t.projectId === p.id)}
              sortMode={sortMode}
              completing={completing}
              onComplete={complete}
              actions={actions}
              allProjects={data.projects}
              T={T}
            />
          ))
        )}
      </section>

      <aside className="col-side">
        <div className="side-head">
          <h2>ダッシュボードのメモ</h2>
          <button className="linkbtn" onClick={onGoMemo}>
            メモ一覧
          </button>
        </div>
        {pinned.length === 0 ? (
          <div className="empty small">
            メモタブで「ダッシュボードに表示」を入れると、ここに出て編集できます。
          </div>
        ) : (
          pinned.map((m) => <DashMemo key={m.id} memo={m} actions={actions} />)
        )}
      </aside>
    </div>
  );
}

function ProjectGroup({ project, tasks, sortMode, completing, onComplete, actions, allProjects, T, drag }) {
  const [draft, setDraft] = useState("");
  const [due, setDue] = useState("");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const list =
    sortMode === "due"
      ? [...tasks].sort((a, b) => {
          if (!!a.due !== !!b.due) return a.due ? -1 : 1;
          if (a.due && b.due && a.due !== b.due) return a.due < b.due ? -1 : 1;
          return a.sortOrder - b.sortOrder;
        })
      : [...tasks].sort(bySortOrder);

  const submit = () => {
    if (!draft.trim()) return;
    actions.addTask(project, draft.trim(), due);
    setDraft("");
    setDue("");
  };

  return (
    <section className={"group" + (drag && drag.dragging ? " lifted" : "")} data-project={project.id}
      style={{ ...projectVars(project.color), ...(drag ? drag.style : null) }}>
      <div className="group-head" {...(drag ? drag.pressProps : {})}>
        <h2 className="group-name">{project.name}</h2>
        <span className="group-count">{tasks.length}</span>
      </div>

      {list.length === 0 ? (
        <ul className="rows">
          <li className="row row-empty">残っているものはありません</li>
        </ul>
      ) : (
        <Sortable
          className="rows"
          items={list}
          disabled={sortMode !== "manual"}
          onReorder={(from, to) => actions.reorderTasks(list, from, to)}
          renderItem={(t, i, { handleProps, style, dragging }) => {
            const over = t.due && t.due < T;
            const isToday = t.due === T;
            if (editingId === t.id) {
              return (
                <li className="row editing" style={style}>
                  <TaskEditForm
                    task={t}
                    projects={allProjects}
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
                className={`row${completing.includes(t.id) ? " done" : ""}${dragging ? " dragging" : ""}`}
                style={style}
              >
                {sortMode === "manual" && <Handle handleProps={handleProps} />}
                <button className="check" aria-label={`${t.title} を完了`} onClick={() => onComplete(t.id)}>
                  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                    <path d="M5 10.5l3.2 3.2L15 7" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button className="row-title edit-target" onClick={() => setEditingId(t.id)} title="クリックして編集">
                  {t.title}
                </button>
                {t.due ? (
                  <button
                    className={`due edit-target ${over ? "over" : isToday ? "today" : ""}`}
                    onClick={() => setEditingId(t.id)}
                    title="クリックして期限を変更"
                  >
                    {over ? `${fmtShort(t.due)} 超過` : isToday ? "今日" : fmtShort(t.due)}
                  </button>
                ) : (
                  <button className="due addduebtn" onClick={() => setEditingId(t.id)} title="期限をつける">
                    ＋期限
                  </button>
                )}
                <button className="row-x" onClick={() => actions.deleteTask(t.id)} aria-label="削除">
                  ×
                </button>
              </li>
            );
          }}
        />
      )}

      {adding ? (
        <div className="addbar">
          <input
            autoFocus
            value={draft}
            placeholder="やること"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") setAdding(false);
            }}
          />
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          <button className="btn" onClick={submit}>
            追加
          </button>
          <button className="btn ghost" onClick={() => setAdding(false)}>
            閉じる
          </button>
        </div>
      ) : (
        <button className="addopen" onClick={() => setAdding(true)}>
          ＋ {project.name}に追加
        </button>
      )}
    </section>
  );
}

function DashMemo({ memo, actions }) {
  const [editing, setEditing] = useState(false);
  const firstText = memo.blocks.find((b) => b.type === "text");
  const text = firstText?.text ?? "";
  const imgs = memo.blocks.filter((b) => b.type === "image");

  const save = (val) => {
    const blocks = firstText
      ? memo.blocks.map((b) => (b.id === firstText.id ? { ...b, text: val } : b))
      : [{ id: crypto.randomUUID(), type: "text", text: val }, ...memo.blocks];
    actions.updateMemo(memo.id, { blocks });
  };

  return (
    <article className="memocard">
      <header>
        <h3>{memo.title}</h3>
        <button className="linkbtn" onClick={() => setEditing((v) => !v)}>
          {editing ? "編集を終える" : "編集"}
        </button>
      </header>
      {editing ? (
        <textarea
          className="memoedit"
          defaultValue={text}
          onBlur={(e) => save(e.target.value)}
          rows={Math.max(4, text.split("\n").length + 1)}
        />
      ) : (
        <p className="memobody">{text}</p>
      )}
      {imgs.length > 0 && (
        <div className="thumbs">
          {imgs.map((b) => (
            <img key={b.id} src={imgSrc(b.src)} alt="" />
          ))}
        </div>
      )}
      <footer>更新 {fmtShort((memo.updatedAt || "").slice(0, 10))}</footer>
    </article>
  );
}
