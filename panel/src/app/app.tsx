import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import kaneoIcon from "../../../vendor/kaneo/apps/web/public/favicon.svg";
import type {
  PanelState,
  TaskCard,
  TaskColumn,
  TaskRelation,
  TaskRow,
  TaskSelection,
} from "../../../plugin/src/protocol";
import { TreeNavigation } from "../features/tasks/tree-navigation";
import { useNavigation } from "../integration/orca/use-navigation";
import { useWorkspaceNavigation } from "../features/tasks/workspace-navigation";
import { clearTaskDrafts, usePendingActions } from "../features/chat/task-drafts";
import { readBoard, readRelations } from "../integration/orca/board";
import { topLevelRows } from "../features/tasks/top-level-rows";
import { Settings } from "../features/settings/settings";
import type { ProjectCatalog } from "../features/settings/project-links";
import { TaskDetail } from "../features/tasks/task-detail";
import { TaskList } from "../features/tasks/task-list";
import { refreshTask } from "../../../plugin/src/board-query";
import { filterTasks } from "../features/tasks/task-filters";
import { TaskFilterControls } from "../features/tasks/task-filter-controls";
import { useBoardViews } from "../features/tasks/use-board-views";
import { TaskToolbar } from "../features/tasks/task-toolbar";
import { describeError, request } from "../integration/orca/bridge";
import { useTheme } from "../theme/theme";
import { Status } from "./controls";
import { PanelFooter } from "./panel-footer";

const narrow = matchMedia("(max-width: 740px)");
function subscribeWidth(notify: () => void) {
  narrow.addEventListener("change", notify);
  return () => narrow.removeEventListener("change", notify);
}

export function App() {
  const [connection, setConnection] = useState<PanelState>();
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<"connection" | "links">();
  const { offer, close } = useNavigation(connection?.connected ? connection.connectionId : "", !!settings);
  const [editor, setEditor] = useState<TaskSelection>();
  const [revision, setRevision] = useState(0);
  const [linkRevision, setLinkRevision] = useState(0);
  const pendingEdit = useRef(false);
  const loadVersion = useRef(0);
  const appearance = useTheme(connection?.themeScope || "default");

  function receive(next: PanelState) {
    clearTaskDrafts();
    setConnection(next);
    setSettings(next.connected ? undefined : "connection");
    setRevision((value) => value + 1);
  }

  async function load() {
    const version = ++loadVersion.current;
    setError("");
    try {
      const current = await request("state");
      if (version === loadVersion.current) receive(current);
    } catch (error) {
      if (version === loadVersion.current)
        setError(describeError(error, "Не удалось связаться с плагином Orca."));
    }
  }

  useEffect(() => {
    void load();
    const subscription = window.orca?.plugin?.on("connection.changed", () => {
      // Invalidate the previous account before asking for the next one.
      setConnection(undefined);
      if (!pendingEdit.current) void load();
    });
    return () => {
      loadVersion.current++;
      subscription?.dispose();
      clearTaskDrafts();
    };
  }, []);

  async function change(action: () => Promise<PanelState>) {
    if (pendingEdit.current) return;
    pendingEdit.current = true;
    ++loadVersion.current;
    try {
      receive(await action());
    } finally {
      pendingEdit.current = false;
    }
  }

  return (
    <main className="flex h-full flex-col overflow-clip bg-background text-foreground">
      {!connection && (
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <img src={kaneoIcon} alt="" className="size-5 rounded-sm" />
          <span className="text-sm font-semibold">Kaneo</span>
        </header>
      )}
      {!connection ? (
        <div className="p-3">
          <Status retry={error ? load : undefined}>{error || "Проверяем подключение…"}</Status>
        </div>
      ) : (
        <>
          {settings && (
            <Settings
              key={revision}
              initialTab={settings}
              connection={connection}
              onBack={() => {
                setSettings(undefined);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLButtonElement>('.task-pane [aria-label="Настройки"]')
                    ?.focus(),
                );
              }}
              onConnection={change}
              onLinksChanged={() => setLinkRevision((value) => value + 1)}
            />
          )}
          {connection.connected && (
            <div inert={!!offer} className={settings ? "hidden" : "flex min-h-0 flex-1"}>
              <TaskDesk
                key={revision}
                settingsOpen={!!settings || !!offer}
                onEditor={setEditor}
                initialProject={connection.projectId}
                connectionId={connection.connectionId}
                linkRevision={linkRevision}
                draftScope={connection.themeScope || "default"}
                appearance={appearance}
                account={connection.account}
                onSettings={() => setSettings("connection")}
              />
            </div>
          )}
          {offer && (
            <TreeNavigation
              key={offer.id}
              offer={offer}
              editor={editor}
              draftScope={connection.themeScope || "default"}
              onBack={close}
              onSetup={() => { close(); setSettings("links"); }}
            />
          )}
        </>
      )}
      {settings && <PanelFooter appearance={appearance} account={connection?.account} />}
    </main>
  );
}

const backlog: TaskColumn[] = [
  { id: "planned", name: "Запланировано", icon: "Clock", isFinal: false, position: 0 },
  { id: "archived", name: "Архив", icon: "Archive", isFinal: true, position: 1 },
];

function TaskDesk({
  settingsOpen,
  onEditor,
  initialProject,
  connectionId,
  linkRevision,
  draftScope,
  appearance,
  account,
  onSettings,
}: {
  settingsOpen: boolean;
  onEditor: (task?: TaskSelection) => void;
  initialProject: string;
  connectionId: string;
  linkRevision: number;
  draftScope: string;
  appearance: ReturnType<typeof useTheme>;
  account: string;
  onSettings: () => void;
}) {
  const [catalog, setCatalog] = useState<ProjectCatalog>({ projects: [] });
  const [projectId, setProjectId] = useState(initialProject);
  const [rows, setRows] = useState<TaskRow[]>([]);
  const [columns, setColumns] = useState<TaskColumn[]>([]);
  const [includeSubtasks, setIncludeSubtasks] = useState(true);
  const [relations, setRelations] = useState<TaskRelation[]>([]);
  const [viewEditing, setViewEditing] = useState(false);
  const [visitId, setVisitId] = useState("");
  const [selected, setSelected] = useState("");
  const [mobileDetail, setMobileDetail] = useState(false);
  const [detailDismissed, setDetailDismissed] = useState(false);
  const [openingLinkedTask, setOpeningLinkedTask] = useState(false);
  const [headingFocusId, setHeadingFocusId] = useState("");
  const openingLink = useRef("");
  const rowTrigger = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("Загрузка проектов…");
  const [failed, setFailed] = useState<"projects" | { projectId: string; taskId?: string; manual: boolean }>();
  const [relationWarning, setRelationWarning] = useState("");
  const pending = useRef<AbortController | null>(null);
  const version = useRef(0);
  const desk = useRef<HTMLDivElement>(null);
  const mobile = useSyncExternalStore(subscribeWidth, () => narrow.matches);

  const start = useCallback((message: string) => {
    pending.current?.abort();
    pending.current = new AbortController();
    setBusy(true);
    setRelationWarning("");
    setNotice(message);
    setFailed(undefined);
    setVisitId("");
    setRows([]);
    setColumns([]);
    setRelations([]);
    setSelected("");
    setMobileDetail(false);
    setDetailDismissed(false);
    setHeadingFocusId("");
    openingLink.current = "";
    setOpeningLinkedTask(false);
    return ++version.current;
  }, []);

  const follow = useCallback(async (id: string, signal: AbortSignal) => {
    const [board, related] = await Promise.all([
      readBoard(id, signal),
      readRelations(id, signal).catch(() => null),
    ]);
    signal.throwIfAborted();
    start("");
    setProjectId(id);
    setIncludeSubtasks(board.includeSubtasks !== false);
    setRows(board.tasks);
    setColumns(board.columns);
    if (related) setRelations(related.relations);
    else setRelationWarning("Не удалось загрузить связи. Задачи показаны плоским списком.");
    setBusy(false);
  }, [start]);

  const [editing, setEditing] = useState(false);
  const pendingAction = usePendingActions();
  const navigation = useWorkspaceNavigation(
    catalog.projects, projectId, busy, editing || viewEditing || settingsOpen || pendingAction, follow,
  );

  const views = useBoardViews(connectionId, projectId, navigation.tree, setViewEditing);
  const { query, board, visit, treeTasks } = views;

  async function loadTasks(id: string, manual: boolean, linkedTaskId?: string) {
    if (manual) navigation.manual();
    const current = start("Загрузка задач…");
    const signal = pending.current!.signal;
    if (linkedTaskId) {
      openingLink.current = linkedTaskId;
      setOpeningLinkedTask(true);
    }
    try {
      if (manual && id !== projectId) {
        const saved = await request("selectProject", { projectId: id });
        if (current !== version.current) return;
        setProjectId(saved.projectId);
      } else setProjectId(id);
      void readRelations(id, signal)
        .then(({ relations }) => {
          if (current === version.current) setRelations(relations);
        })
        .catch(() => {
          if (current === version.current)
            setRelationWarning("Не удалось загрузить связи. Задачи показаны плоским списком.");
        });
      const { tasks, columns, includeSubtasks } = await readBoard(id, signal);
      if (current !== version.current) return;
      setIncludeSubtasks(includeSubtasks !== false);
      setRows(tasks);
      setColumns(columns);
      setNotice("");
      if (linkedTaskId && openingLink.current === linkedTaskId) {
        setHeadingFocusId(linkedTaskId);
        showTask(linkedTaskId);
      }
    } catch (error) {
      if (current !== version.current) return;
      setFailed({ projectId: id, taskId: linkedTaskId, manual });
      setNotice(describeError(error, "Не удалось загрузить задачи."));
    } finally {
      if (current === version.current) {
        setBusy(false);
        openingLink.current = "";
        setOpeningLinkedTask(false);
      }
    }
  }

  async function refresh() {
    const current = start("Загрузка проектов…");
    try {
      const signal = pending.current!.signal;
      const [result, prefs] = await Promise.all([
        request("projects", undefined, { signal, timeoutMs: 110000 }),
        request("workflowPreferences", undefined, { signal }).catch(() => null),
      ]);
      if (current !== version.current) return;
      setCatalog(result);
      const pin = result.projects.find((entry) => entry.id === prefs?.pin);
      const project = pin ?? (projectId
        ? result.projects.find((entry) => entry.id === projectId)
        : result.projects[0]);
      if (projectId && !project) {
        setNotice("Выбранный проект недоступен. Обновите список или выберите другой проект.");
        setFailed("projects");
        return;
      }
      if (project) await loadTasks(project.id, false);
      else {
        setProjectId("");
        setNotice("Нет доступных проектов.");
      }
    } catch (error) {
      if (current !== version.current) return;
      setFailed("projects");
      setNotice(describeError(error, "Не удалось загрузить проекты."));
    } finally {
      if (current === version.current) setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
    return () => {
      version.current++;
      pending.current?.abort();
    };
  }, []);

  const recordVisit = useCallback(() => {
    if (!visitId) return;
    setVisitId("");
    visit(visitId);
  }, [visit, visitId]);

  const refreshRow = useCallback(
    (fresh: TaskCard) => {
      setSelected(id => id || fresh.id);
      setRows(current => current.map(row =>
        row.id === fresh.id ? refreshTask(row, fresh, [...columns, ...backlog]) : row
      ));
    },
    [columns],
  );

  function showTask(id: string) {
    setVisitId(id);
    setSelected(id);
    setMobileDetail(true);
    setDetailDismissed(false);
  }

  function clearSelection() {
    setVisitId("");
    setSelected("");
    setMobileDetail(false);
    setDetailDismissed(false);
  }

  function openLinkedTask(nextProject: string, id: string) {
    if (navigation.pinned && nextProject !== projectId) return false;
    if (nextProject !== projectId) void loadTasks(nextProject, true, id);
    else {
      setHeadingFocusId(id);
      showTask(id);
    }
    return true;
  }

  const { scope, text, mine } = query;
  const filtered = Boolean(text.trim() || mine || query.statuses.length || query.priorities.length ||
    query.labelIds.length || query.assigneeIds.length || query.due !== "any" || query.quick !== "all");
  const flat = query.quick === "recent" || query.sort !== "priority";
  const waiting = views.loading || (query.quick === "activeTree" && treeTasks === undefined);
  const matching = waiting ? [] : filterTasks(rows, query, {
    columns: [...columns, ...backlog], pinned: board?.pinned ?? [], recent: board?.recent ?? [],
    activeTree: treeTasks ?? null,
  });
  const visible = filtered || flat || includeSubtasks ? matching : topLevelRows(matching, relations);
  const task = selected
    ? rows.find((task) => task.id === selected)
    : !mobile
      ? visible[0]
      : undefined;
  const taskId = detailDismissed ? "" : selected || task?.id || "";
  const trackEditor = useCallback((active: boolean) => {
    // Keep an implicitly displayed card stable when a background filter update changes the first row.
    if (active && taskId) setSelected(taskId);
    setEditing(active);
    onEditor(active ? { projectId, taskId } : undefined);
  }, [onEditor, projectId, taskId]);
  const detailOpen = openingLinkedTask || (mobileDetail && !!taskId);
  const message = [
    views.error,
    notice || (waiting ? "Загрузка выборки…" : filtered && !visible.length ? "По этому фильтру задач не найдено." : ""),
    catalog.warning,
    relationWarning,
  ]
    .filter(Boolean)
    .join(" ");
  const retry =
    failed === "projects"
      ? refresh
      : failed
        ? () => loadTasks(failed.projectId, failed.manual, failed.taskId)
        : undefined;
  const groups = busy || failed ? [] : scope === "backlog" ? backlog :
    scope === "all" ? [...columns, ...backlog] : columns;

  return (
    <div ref={desk} className="task-desk min-h-0 w-full" data-detail-open={detailOpen}>
      <div className="task-pane flex min-h-0 min-w-0 flex-col border-r">
        <TaskToolbar
          projects={catalog.projects}
          projectId={projectId}
          busy={busy || views.loading || viewEditing}
          scope={scope}
          query={text}
          onQuery={(value) => {
            clearSelection();
            views.onQuery({ ...query, text: value });
          }}
          mine={mine}
          onMine={() => {
            clearSelection();
            views.onQuery({ ...query, mine: !mine });
          }}
          count={visible.length}
          onProject={id => void loadTasks(id, true)}
          pinned={navigation.pinned}
          canPin={navigation.canPin}
          onPin={navigation.togglePin}
          onRefresh={refresh}
          onSettings={onSettings}
          onScope={next => {
            clearSelection();
            views.onQuery({ ...query, scope: next });
          }}
        />
        <TaskFilterControls
          key={"filters:" + projectId}
          rows={rows}
          columns={[...columns, ...backlog]}
          query={query}
          activeId={views.activeId}
          defaultId={board?.defaultId ?? ""}
          views={board?.views ?? []}
          treeAvailable={!!treeTasks}
          disabled={!board || busy || !!failed}
          onQuery={next => { clearSelection(); views.onQuery(next); }}
          onView={id => { clearSelection(); views.onView(id); }}
          onManage={views.onManage}
          onEditing={views.onEditing}
        />
        {navigation.banner}
        <TaskList
          key={projectId}
          groups={groups}
          relations={relations}
          allRows={rows}
          flat={flat}
          rows={visible}
          message={message}
          retry={retry ?? (!board && views.error ? views.retry : undefined)}
          filtered={filtered}
          selected={selected || taskId}
          onSelect={(id, trigger) => {
            rowTrigger.current = trigger ?? null;
            setHeadingFocusId("");
            showTask(id);
          }}
        />
        <PanelFooter appearance={appearance} account={account} />
      </div>
      <TaskDetail
        key={JSON.stringify([projectId, taskId, linkRevision])}
        connectionId={connectionId}
        draftScope={draftScope}
        taskId={taskId}
        projectId={projectId}
        catalog={catalog}
        rows={rows}
        columns={[...columns, ...backlog]}
        onEditing={trackEditor}
        onOpenTask={openLinkedTask}
        favorite={board?.pinned.includes(taskId) ?? false}
        onFavorite={board ? () => views.favorite(taskId) : undefined}
        onLoaded={refreshRow}
        onVisit={visitId === taskId ? recordVisit : undefined}
        focusHeading={Boolean(taskId && headingFocusId === taskId)}
        openingLinkedTask={openingLinkedTask}
        mobileOpen={mobile && detailOpen}
        onBack={() => {
          setVisitId("");
          openingLink.current = "";
          setOpeningLinkedTask(false);
          setMobileDetail(false);
          setDetailDismissed(true);
          requestAnimationFrame(() => {
            const trigger = rowTrigger.current;
            const source = trigger?.getClientRects().length ? trigger : null;
            const pane = desk.current?.querySelector(".task-pane");
            const activeRow = taskId
              ? pane?.querySelector<HTMLButtonElement>(`[data-task-row="${CSS.escape(taskId)}"]`)
              : null;
            (
              source ??
              (activeRow?.getClientRects().length ? activeRow : null) ??
              pane?.querySelector<HTMLButtonElement>(
                'button[aria-label="Поиск задач"], input[type="search"]',
              )
            )?.focus();
          });
        }}
      />
    </div>
  );
}
