import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import { uid, today, moveOrder, bySortOrder } from "./util.js";

const CACHE_PREFIX = "bsj.todo-cache-v2:";
const POLL_MS = 20000;

const empty = { projects: {}, tasks: {}, memos: {} };

function loadCache(CACHE_KEY) {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return { data: empty, seq: 0 };
    const p = JSON.parse(raw);
    return { data: { ...empty, ...p.data }, seq: p.seq || 0 };
  } catch {
    return { data: empty, seq: 0 };
  }
}

export function useStore(baseUrl) {
  const CACHE_KEY = CACHE_PREFIX + baseUrl;
  const boot = useRef(loadCache(CACHE_KEY)).current;
  const [data, setData] = useState(boot.data);
  const [seq, setSeq] = useState(boot.seq);
  const [status, setStatus] = useState({
    online: navigator.onLine,
    syncing: false,
    lastSync: null,
    booted: boot.seq > 0,
    message: null,
    error: null,
  });

  // 書き込み時に最新の rev を読むための鏡。state の古い値を掴まないため。
  const ref = useRef(data);
  ref.current = data;
  const seqRef = useRef(seq);
  seqRef.current = seq;
  // 同じレコードへの書き込みを直列化する（rev の追い越しを防ぐ）
  const chains = useRef({});

  const notify = (message) => {
    setStatus((s) => ({ ...s, message }));
    setTimeout(() => setStatus((s) => (s.message === message ? { ...s, message: null } : s)), 4000);
  };

  const merge = useCallback((rows) => {
    setData((d) => {
      const next = { projects: { ...d.projects }, tasks: { ...d.tasks }, memos: { ...d.memos } };
      for (const kind of ["projects", "tasks", "memos"]) {
        for (const r of rows[kind] || []) next[kind][r.id] = r;
      }
      return next;
    });
  }, []);

  const mergeOne = useCallback((kind, row) => {
    if (!row) return;
    setData((d) => ({ ...d, [kind]: { ...d[kind], [row.id]: row } }));
  }, []);

  /* ---- 差分取得。時刻ではなく seq で引くので端末の時計に影響されない ---- */
  const pull = useCallback(async () => {
    if (!navigator.onLine) return;
    setStatus((s) => ({ ...s, syncing: true }));
    try {
      const res = await api.sync(seqRef.current);
      merge(res);
      if (res.seq > seqRef.current) setSeq(res.seq);
      setStatus((s) => ({ ...s, syncing: false, booted: true, lastSync: new Date(), error: null }));
    } catch (e) {
      setStatus((s) => ({ ...s, syncing: false, error: e.message }));
    }
  }, [merge]);

  useEffect(() => {
    pull();
    const t = setInterval(pull, POLL_MS);
    const onFocus = () => pull();
    const onOnline = () => {
      setStatus((s) => ({ ...s, online: true }));
      pull();
    };
    const onOffline = () => setStatus((s) => ({ ...s, online: false }));
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [pull]);

  // 閲覧用のキャッシュ。オフラインでも最後に見た内容は開ける。
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ data, seq }));
      } catch {}
    }, 500);
    return () => clearTimeout(t);
  }, [data, seq]);

  /* ---- 書き込み ---------------------------------------------------- */
  const write = useCallback(
    (kind, id, fields, opts = {}) => {
      if (!navigator.onLine) {
        notify("オフラインです。編集するには接続してください。");
        return Promise.resolve(null);
      }
      const run = async () => {
        const current = ref.current[kind][id];
        const rev = opts.create ? 0 : current?.rev ?? 0;
        try {
          const row = await api.put(kind, id, { rev, ...fields });
          mergeOne(kind, row);
          return row;
        } catch (e) {
          if (e.conflict) {
            mergeOne(kind, e.current);
            if (opts.keepMine) {
              // メモ本文はどちらも消さない。自分の内容を別メモとして残す。
              const copyId = uid();
              await api.put("memos", copyId, {
                rev: 0,
                scope: e.current.scope,
                title: `${fields.title ?? e.current.title}（競合コピー）`,
                blocks: fields.blocks ?? e.current.blocks,
                pinned: false,
                onDashboard: false,
                sortOrder: (e.current.sortOrder ?? 1) + 0.5,
              }).then((r) => mergeOne("memos", r));
              notify("他の端末で更新されていました。自分の内容は競合コピーとして残しました。");
            } else {
              notify("他の端末の変更を取り込みました。");
            }
            return e.current;
          }
          notify(`保存できませんでした: ${e.message}`);
          throw e;
        }
      };
      const prev = chains.current[id] || Promise.resolve();
      const p = prev.then(run, run);
      chains.current[id] = p.catch(() => {});
      return p;
    },
    [mergeOne]
  );

  const remove = useCallback(
    async (kind, id) => {
      if (!navigator.onLine) return notify("オフラインです。編集するには接続してください。");
      const cur = ref.current[kind][id];
      if (!cur) return;
      try {
        mergeOne(kind, await api.remove(kind, id, cur.rev));
      } catch (e) {
        if (e.conflict) {
          mergeOne(kind, e.current);
          notify("他の端末の変更を取り込みました。もう一度お試しください。");
        } else notify(`削除できませんでした: ${e.message}`);
      }
    },
    [mergeOne]
  );

  /* ---- 派生ビュー（削除済みは常に除外） ----------------------------- */
  const live = useMemo(() => {
    const f = (m) => Object.values(m).filter((r) => !r.deletedAt);
    return {
      projects: f(data.projects).sort(bySortOrder),
      tasks: f(data.tasks),
      memos: f(data.memos),
    };
  }, [data]);

  /* ---- 具体的な操作 -------------------------------------------------- */
  const actions = useMemo(() => {
    const lastOrder = (arr) => (arr.length ? Math.max(...arr.map((x) => x.sortOrder)) + 1 : 1);

    const reorder = (kind, list, from, to) => {
      const { id, sortOrder, rebalance } = moveOrder(list, from, to);
      if (rebalance) return Promise.all(rebalance.map((r) => write(kind, r.id, { sortOrder: r.sortOrder })));
      return write(kind, id, { sortOrder });
    };

    return {
      pull,

      addProject: (scope, name, color) =>
        write("projects", uid(), {
          scope,
          name,
          color,
          sortOrder: lastOrder(live.projects.filter((p) => p.scope === scope)),
        }, { create: true }),
      updateProject: (id, patch) => write("projects", id, patch),
      deleteProject: (id) => remove("projects", id),
      reorderProjects: (list, from, to) => reorder("projects", list, from, to),

      addTask: (project, title, due) =>
        write("tasks", uid(), {
          scope: project.scope,
          projectId: project.id,
          title,
          due: due || null,
          completedAt: null,
          sortOrder: lastOrder(live.tasks.filter((t) => t.projectId === project.id && !t.completedAt)),
        }, { create: true }),
      updateTask: (id, patch) => write("tasks", id, patch),
      completeTask: (id) => write("tasks", id, { completedAt: today() }),
      uncompleteTask: (id) => write("tasks", id, { completedAt: null }),
      deleteTask: (id) => remove("tasks", id),
      reorderTasks: (list, from, to) => reorder("tasks", list, from, to),

      addMemo: (scope) =>
        write("memos", uid(), {
          scope,
          title: "無題のメモ",
          blocks: [{ id: uid(), type: "text", text: "" }],
          pinned: false,
          onDashboard: false,
          sortOrder: lastOrder(live.memos.filter((m) => m.scope === scope)),
        }, { create: true }),
      updateMemo: (id, patch) =>
        write("memos", id, patch, { keepMine: "blocks" in patch || "title" in patch }),
      deleteMemo: (id) => remove("memos", id),
      reorderMemos: (list, from, to) => reorder("memos", list, from, to),
    };
  }, [write, remove, pull, live]);

  return { data: live, status, actions };
}
