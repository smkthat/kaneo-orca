import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { defaultQuery, selectView, startupView, withTree } from "../../../../plugin/src/board-query";
import type {
  BoardChange, BoardViews, TreeRef, ViewAction, WorkflowQuery,
} from "../../../../plugin/src/protocol";
import { describeError, request } from "../../integration/orca/bridge";

type Session = {
  projectId: string;
  connectionId: string;
  current?: BoardViews;
  queue: Promise<void>;
  generation: number;
  editing: boolean;
  initialized?: boolean;
  local?: Partial<Pick<WorkflowQuery, "text" | "mine" | "scope">>;
  deferred?: boolean;
};

function empty() {
  return { activeId: "", query: defaultQuery() };
}

/** Resolve one reverse index entry for the board. Never query individual cards to build a filter. */
function useTreeTasks(projectId: string, tree: TreeRef | null | undefined) {
  const [tasks, setTasks] = useState<string[] | null>();
  useLayoutEffect(() => {
    if (!tree) {
      setTasks(tree);
      return;
    }
    const target = tree;
    let pending: AbortController;
    function load() {
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      setTasks(undefined);
      void request("linkedTasks", { tree: target, projectId }, { signal })
        .then(result => {
          if (signal.aborted) return;
          setTasks(result.complete || result.checkedProject === projectId
            ? result.tasks.filter(task => task.projectId === projectId).map(task => task.taskId)
            : null);
        })
        .catch(() => { if (!signal.aborted) setTasks(null); });
    }
    load();
    const subscription = window.orca?.plugin?.on("treeLinks.changed", load);
    return () => {
      pending.abort();
      subscription?.dispose();
    };
  }, [projectId, tree]);
  return tasks;
}

/** Serialize gestures within this panel. A stale snapshot cancels queued writes, never replays them. */
export function useBoardViews(connectionId: string, projectId: string, focus: TreeRef | null | undefined, setEditing: (value: boolean) => void) {
  const tree = useTreeTasks(projectId, focus);
  const session = useRef<Session | null>(null);
  const [board, setBoard] = useState<BoardViews>();
  const [selection, setSelection] = useState(empty);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  // A visit may return the first complete snapshot after the startup read failed.
  const accept = useCallback((state: Session, current: BoardViews) => {
    state.current = current;
    if (state !== session.current) return false;
    setBoard(current);
    setReadError("");
    if (!state.initialized) {
      const start = startupView(current);
      const query = { ...start.query, ...state.local };
      const changed = query.text !== start.query.text || query.scope !== start.query.scope || query.mine !== start.query.mine;
      setSelection({ activeId: changed ? "" : start.activeId, query });
      state.initialized = true;
    } else {
      setSelection(old => !old.activeId || current.views.some(v => v.id === old.activeId) ? old : { ...old, activeId: "" });
    }
    return true;
  }, []);

  const read = useCallback(async (state: Session) => {
    try {
      const { connectionId, projectId } = state;
      accept(state, await request("boardViews", { connectionId, projectId }));
    } catch (cause) {
      if (state === session.current) {
        state.current = undefined;
        setBoard(undefined);
        setReadError(describeError(cause, "Не удалось прочитать выборки."));
      }
    } finally {
      if (state === session.current) setLoading(false);
    }
  }, [accept]);

  function retry() {
    const state = session.current;
    if (!state || loading) return;
    setLoading(true);
    state.queue = state.queue.then(() => {
      if (state === session.current) return read(state);
    });
  }

  useLayoutEffect(() => {
    setBoard(undefined);
    setReadError("");
    setError("");
    setEditing(false);
    setSelection(empty());
    setLoading(!!projectId);
    if (!projectId) return;
    const state: Session = { projectId, connectionId, queue: Promise.resolve(), generation: 0, editing: false };
    session.current = state;
    state.queue = read(state);
    const subscription = window.orca?.plugin?.on("boardViews.changed", event => {
      if (event.projectId !== projectId || event.connectionId !== connectionId) return;
      state.queue = state.queue.then(async () => {
        if (state !== session.current || event.revision === state.current?.revision) return;
        if (state.editing) {
          state.deferred = true;
          return;
        }
        await read(state);
      });
    });
    return () => {
      session.current = null;
      subscription?.dispose();
    };
  }, [connectionId, projectId, read, setEditing]);

  const save = useCallback((action: BoardChange | "clearTree", seenRevision?: string) => {
    const state = session.current;
    if (!state) return Promise.resolve(false);
    const generation = state.generation;
    const result = state.queue.then(async () => {
      // Read the latest conditions after earlier queued writes to avoid restoring an old query.
      if (action === "clearTree" && state.current?.query.quick !== "activeTree") return true;
      const change: BoardChange = action === "clearTree"
        ? { kind: "query", query: { ...state.current!.query, quick: "all" } }
        : action;
      // Completed visits and filter updates belong to the board that accepted the gesture.
      if (change.kind !== "visit" && (!state.current || generation !== state.generation ||
          (state !== session.current && change.kind !== "query"))) return false;
      try {
        const updated = await request("changeBoardViews", {
          projectId: state.projectId, connectionId: state.connectionId,
          revision: seenRevision ?? state.current?.revision ?? "", change,
        });
        if (!accept(state, updated)) return false;
        setError("");
        if (change.kind === "create") {
          const activeId = updated.views.at(-1)?.id ?? "";
          setSelection(old => ({ ...old, activeId }));
        }
        return true;
      } catch (cause) {
        if (state !== session.current) return false;
        state.generation++;
        setError(describeError(cause, "Не удалось сохранить выбор."));
        await read(state);
        return false;
      }
    });
    state.queue = result.then(() => {});
    return result;
  }, [accept, read]);

  // Only loss of focus clears the selection. The row filter ignores temporarily unavailable links.
  const available = focus === null ? null : tree ?? undefined;
  const query = withTree(selection.query, available);
  useLayoutEffect(() => {
    if (query === selection.query) return;
    setSelection({ ...selection, query });
    // Clear the last ad hoc tree filter, leaving named views and other conditions intact.
    if (!selection.activeId) void save("clearTree");
  }, [query, selection, save]);

  function choose(next: ReturnType<typeof empty>) {
    const normalized = withTree(next.query, available);
    const state = session.current;
    if (state && !state.initialized) {
      // The toolbar stays usable during a failed initial read. Keep only the user's edits.
      for (const field of ["text", "mine", "scope"] as const) {
        if (normalized[field] !== query[field]) state.local = { ...state.local, [field]: normalized[field] };
      }
    }
    setSelection({ ...next, query: normalized });
    // Search text is persisted only inside a named view.
    if (board && JSON.stringify({ ...normalized, text: "" }) !== JSON.stringify({ ...query, text: "" })) {
      void save({ kind: "query", query: normalized });
    }
  }

  return {
    board, query, treeTasks: tree, loading, error: readError || error, activeId: selection.activeId,
    retry,
    onEditing: useCallback((open: boolean) => {
      const state = session.current;
      if (state) {
        state.editing = open;
        if (!open && state.deferred) {
          state.deferred = false;
          state.queue = state.queue.then(() => read(state));
        }
      }
      setEditing(open);
    }, [setEditing, read]),
    // A queued refresh cannot authorize deleting or renaming a view the user has not seen.
    onManage: (change: ViewAction) => save(change, change.kind === "create" ? undefined : board?.revision),
    onQuery: (next: WorkflowQuery) => choose({ query: next, activeId: "" }),
    onView: (id: string) => { if (board) choose(selectView(board, selection.activeId, id)); },
    favorite: (taskId: string) => void save({ kind: "favorite", taskId, pinned: !board?.pinned.includes(taskId) }),
    visit: useCallback((taskId: string) => { void save({ kind: "visit", taskId }); }, [save]),
  };
}
