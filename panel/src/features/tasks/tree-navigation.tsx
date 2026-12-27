import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { NavigationOffer, NavigationTarget, TaskCard, TaskSelection } from "../../../../plugin/src/protocol";
import { Status } from "../../app/controls";
import { readBoard } from "../../integration/orca/board";
import { describeError, readNavigation, request } from "../../integration/orca/bridge";
import type { ProjectCatalog } from "../settings/project-links";
import { NavigationPicker } from "./navigation-picker";
import { TaskDetail } from "./task-detail";
import { useBoardViews } from "./use-board-views";

type Board = Awaited<ReturnType<typeof readBoard>>;
type Props = {
  offer: NavigationOffer;
  editor?: TaskSelection;
  draftScope: string;
  onBack: () => void;
  onSetup: () => void;
};

function guard({ connectionId, focus, revision }: NavigationTarget) {
  return { connectionId, focus, revision };
}

function primary(target: NavigationTarget) {
  return target.mode === "card" ? target.entries.find(row => row.primary) : undefined;
}

const stale = "Дерево или связи изменились. Вызовите команду ещё раз.";
const noop = () => {};

/** Keep the original desk mounted and scope every action to the explicitly opened card. */
export function TreeNavigation({ offer, editor, draftScope, onBack, onSetup }: Props) {
  const [target, setTarget] = useState(offer.target);
  const [card, setCard] = useState<TaskSelection | undefined>(primary(target));
  const [loaded, setLoaded] = useState<{ projectId: string; board: Board }>();
  const [catalog, setCatalog] = useState<ProjectCatalog>();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const action = useRef<AbortController | null>(null);
  const { mode, entries, projectId, connectionId } = target;
  const active = card?.projectId ?? projectId;
  const board = loaded?.projectId === active ? loaded.board : undefined;
  const views = useBoardViews(connectionId, card || mode === "search" ? active : "", undefined, noop);
  const { visit } = views;
  const visited = useCallback((task: TaskCard) => visit(task.id), [visit]);

  useEffect(() => () => action.current?.abort(), []);
  useEffect(() => {
    if (!card || catalog) return;
    const controller = new AbortController();
    const { signal } = controller;
    request("projects", undefined, { signal, timeoutMs: 110000 })
      .then(result => { if (!signal.aborted) setCatalog(result); })
      .catch(cause => {
        if (!signal.aborted) setError(describeError(cause, "Проект недоступен."));
      });
    return () => controller.abort();
  }, [card, catalog]);

  // Read an unfiltered board only for an explicit search, migration or card.
  const needsBoard = !!card || mode === "search" || mode === "migrate";
  useEffect(() => {
    if (!needsBoard || !active || board) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readBoard(active, signal).then(async data => {
      if (signal.aborted) return;
      if (!card && (mode === "migrate" || mode === "search")) {
        const first = await request("navigationRefresh", { ...guard(target), intent: offer.intent }, { signal, timeoutMs: 45000 });
        const next = await readNavigation(first, signal);
        if (signal.aborted) return;
        if (next.mode === "migrate") throw new Error("Проверены не все связи. Обновите доску исходного проекта.");
        setTarget(next);
        setCard(primary(next));
      }
      setLoaded({ projectId: active, board: data });
    }).catch(cause => {
      if (!signal.aborted) setError(describeError(cause, "Не удалось загрузить доску."));
    });
    return () => controller.abort();
  }, [active, board, needsBoard, mode, target, offer.intent, card]);

  async function choose(kind: "open" | "primary" | "link" | "return", task: TaskSelection) {
    if (action.current) return;
    action.current = new AbortController();
    const { signal } = action.current;
    setBusy(true);
    setError("");
    try {
      const first = kind === "open" || kind === "return"
        ? await request("navigationRefresh", { ...guard(target), intent: "links" }, { signal })
        : await request("navigationEdit", { ...guard(target), ...task, kind }, { signal, timeoutMs: 45000 });
      const next = await readNavigation(first, signal);
      if (signal.aborted) return;
      if (next.connectionId !== connectionId || next.focus !== target.focus) throw new Error(stale);
      if (kind === "open" && (next.revision !== target.revision || !next.entries.some(row =>
        row.taskId === task.taskId && row.projectId === task.projectId))) throw new Error(stale);
      if (kind === "return" && next.mode !== "list") setLoaded(undefined);
      setTarget(next);
      setCard(kind === "open" ? task : primary(next));
    } catch (cause) {
      if (!signal.aborted) setError(describeError(cause, stale));
    } finally {
      action.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  const title = card ? "Задача дерева" : mode === "list" ? "Связанные задачи" : "Привязка задачи";
  return (
    <section
      aria-label="Задачи активного дерева"
      className="fixed inset-0 z-30 flex min-h-0 flex-col bg-background [&>.task-detail]:flex-1"
      onKeyDown={event => {
        if (event.key === "Escape" && !event.defaultPrevented && !editing && !busy) onBack();
      }}
    >
      <header className="flex min-h-10 items-center justify-between gap-1 border-b px-2">
        <Button size="xs" variant="ghost" autoFocus disabled={busy} onClick={onBack}>
          <ArrowLeft aria-hidden className="size-4" />Вернуться к доске
        </Button>
        <h1 className="pr-1 text-right text-xs font-medium">{title}</h1>
      </header>
      {(error || views.error || target.warning) && <Status>{error || views.error || target.warning}</Status>}
      {card && board && catalog ? (
        <TaskDetail
          key={JSON.stringify([card.projectId, card.taskId])}
          connectionId={connectionId}
          draftScope={draftScope}
          projectId={card.projectId}
          taskId={card.taskId}
          catalog={catalog}
          rows={board.tasks}
          columns={board.columns}
          onEditing={setEditing}
          onReturnToEditor={editor?.taskId === card.taskId && editor.projectId === card.projectId ? onBack : undefined}
          onOpenTask={(projectId, taskId) => { setCard({ projectId, taskId }); return true; }}
          favorite={views.board?.pinned.includes(card.taskId) ?? false}
          onFavorite={views.board ? () => views.favorite(card.taskId) : undefined}
          onLoaded={visited}
          focusHeading
          mobileOpen={false}
          onBack={mode === "list" ? () => void choose("return", card) : onBack}
        />
      ) : mode === "list" && target.warning && !entries.length ? null
        : !card && (mode === "list" || (mode === "search" && board)) ? (
        <NavigationPicker
          mode={mode}
          entries={entries}
          rows={board?.tasks ?? []}
          projectId={projectId}
          branch={target.branch}
          recent={views.board?.recent ?? []}
          pinned={views.board?.pinned ?? []}
          busy={busy}
          onOpen={task => void choose("open", task)}
          onPrimary={task => void choose("primary", task)}
          onLink={task => void choose("link", task)}
        />
      ) : mode === "setup" ? (
        <div className="grid justify-items-start gap-3 p-3 text-sm">
          Сначала свяжите проект Orca с проектом Kaneo.
          <Button size="sm" onClick={onSetup}>Настроить привязку проекта</Button>
        </div>
      ) : !error && <Status>Проверяем задачи дерева…</Status>}
    </section>
  );
}
