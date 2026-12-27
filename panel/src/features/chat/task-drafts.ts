import { useSyncExternalStore } from "react";

type PendingMessage = { text: string; notice: string };
type Draft = {
  pendingMessage?: PendingMessage;
  instruction: string;
  excerpt: string;
  busy: boolean;
  unconfirmed?: string;
};
const empty: Draft = { instruction: "", excerpt: "", busy: false };
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

function notifyChanges() {
  for (const listener of listeners) listener();
}

export function usePendingActions() {
  return useSyncExternalStore(subscribe, () =>
    Array.from(drafts.values()).some((draft) => draft.busy || draft.pendingMessage || draft.unconfirmed),
  );
}

export function clearTaskDrafts() {
  drafts.clear();
  notifyChanges();
}

export function useTaskDraft(
  draftScope: string,
  projectId: string,
  taskId: string,
  kind: "chat" | "worktree",
) {
  const key = JSON.stringify([draftScope, projectId, taskId, kind]);
  const read = () => drafts.get(key) ?? empty;
  const draft = useSyncExternalStore(subscribe, read);

  function write(next: Draft) {
    if (next.busy || next.pendingMessage || next.instruction || next.excerpt || next.unconfirmed)
      drafts.set(key, next);
    else drafts.delete(key);
    notifyChanges();
  }

  function edit(patch: Partial<Pick<Draft, "instruction" | "excerpt">>) {
    const current = read();
    if (!current.busy) write({ ...current, ...patch });
  }

  function beginSubmit() {
    const current = read();
    if (current.busy || current.unconfirmed || current.pendingMessage) return;
    const pending = { ...current, busy: true };
    write(pending);
    return (accepted: boolean | PendingMessage, unconfirmed?: string) => {
      // Поздний ответ от старого подключения не должен вернуть или стереть другой черновик.
      if (read() !== pending) return;
      if (typeof accepted === "object") write({ ...empty, pendingMessage: accepted });
      else write(accepted ? empty : { ...current, unconfirmed });
    };
  }

  return {
    ...draft,
    setInstruction: (instruction: string) => edit({ instruction }),
    setExcerpt: (excerpt: string) => edit({ excerpt }),
    acknowledge: () => write({ ...read(), unconfirmed: undefined }),
    clear: () => write(empty),
    beginSubmit,
  };
}
