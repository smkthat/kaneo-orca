import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import kaneoIcon from "../../../vendor/kaneo/apps/web/public/favicon.svg";
import type {
  PanelState,
  TaskCard,
  TaskColumn,
  TaskRelation,
  TaskRow,
} from "../../../plugin/src/protocol";
import { useWorkspaceNavigation } from "../features/tasks/workspace-navigation";
import { clearTaskDrafts, usePendingActions } from "../features/chat/task-drafts";
import { readBoard, readRelations } from "../integration/orca/board";
import { topLevelRows } from "../features/tasks/top-level-rows";
import { Settings } from "../features/settings/settings";
import type { ProjectCatalog } from "../features/settings/project-links";
import { TaskDetail } from "../features/tasks/task-detail";
import { TaskList } from "../features/tasks/task-list";
import { TaskToolbar, type TaskScope } from "../features/tasks/task-toolbar";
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
  const [settings, setSettings] = useState(false);
  const [revision, setRevision] = useState(0);
  const [linkRevision, setLinkRevision] = useState(0);
  const pendingEdit = useRef(false);
  const loadVersion = useRef(0);
  const appearance = useTheme(connection?.themeScope || "default");

  function receive(next: PanelState) {
    clearTaskDrafts();
    setConnection(next);
    setSettings(!next.connected);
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
              connection={connection}
              onBack={() => {
                setSettings(false);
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
            <div className={settings ? "hidden" : "flex min-h-0 flex-1"}>
              <TaskDesk
                key={revision}
                settingsOpen={settings}
                initialProject={connection.projectId}
                linkRevision={linkRevision}
                draftScope={connection.themeScope || "default"}
                appearance={appearance}
                account={connection.account}
                onSettings={() => setSettings(true)}
              />
            </div>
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
  initialProject,
  linkRevision,
  draftScope,
  appearance,
  account,
  onSettings,
}: {
  settingsOpen: boolean;
  initialProject: string;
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
  const [scope, setScope] = useState<TaskScope>("tasks");
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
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
    setQuery("");
    setMine(false);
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
    catalog.projects, projectId, busy || editing || settingsOpen || pendingAction, follow,
  );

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
        showTask(linkedTaskId, tasks);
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

  const refreshRow = useCallback(
    (fresh: TaskCard) => {
      // Перемещение в другую колонку не должно переключить открытую карточку на соседнюю.
      setSelected((id) => id || fresh.id);
      setRows((current) => {
        const row = current.find((item) => item.id === fresh.id);
        if (!row) return current;
        if (
          row.status === fresh.status &&
          row.key === fresh.key &&
          row.title === fresh.title &&
          row.priority === fresh.priority &&
          row.dueDate === fresh.dueDate &&
          row.mine === fresh.mine &&
          row.assignee === fresh.assignee
        )
          return current;
        const {
          key,
          title,
          status,
          statusName,
          bucket,
          priority,
          dueDate,
          mine,
          assignee,
          assigned,
          assigneeImage,
        } = fresh;
        const knownStatus = [...columns, ...backlog].some((column) => column.id === status);
        const next = {
          ...row,
          key,
          title,
          priority,
          dueDate,
          mine,
          assignee,
          assigned,
          assigneeImage,
          ...(knownStatus ? { status, statusName, bucket } : {}),
        };
        return current.map((item) => (item.id === fresh.id ? next : item));
      });
    },
    [columns],
  );

  function showTask(id: string, entries: TaskRow[]) {
    const bucket = entries.find((task) => task.id === id)?.bucket;
    if (bucket) setScope(bucket);
    setSelected(id);
    setMobileDetail(true);
    setDetailDismissed(false);
  }

  function openLinkedTask(nextProject: string, id: string) {
    if (navigation.pinned && nextProject !== projectId) return false;
    setQuery("");
    setMine(false);
    if (nextProject !== projectId) void loadTasks(nextProject, true, id);
    else {
      setHeadingFocusId(id);
      showTask(id, rows);
    }
    return true;
  }

  const search = query.trim().toLocaleLowerCase();
  const filtered = Boolean(search || mine);
  const matching = filtered
    ? rows.filter(
        (task) =>
          (!mine || task.mine) &&
          (task.key + " " + task.title).toLocaleLowerCase().includes(search),
      )
    : rows;
  const scoped = matching.filter((task) => task.bucket === scope);
  const visible = filtered || includeSubtasks ? scoped : topLevelRows(scoped, relations);
  const task = selected
    ? rows.find((task) => task.id === selected)
    : !mobile
      ? visible[0]
      : undefined;
  const taskId = detailDismissed ? "" : selected || task?.id || "";
  const detailOpen = openingLinkedTask || (mobileDetail && !!taskId);
  const message = [
    notice || (filtered && !visible.length ? "По этому фильтру задач не найдено." : ""),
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
  const groups = scope === "backlog" ? (busy || failed ? [] : backlog) : columns;

  return (
    <div ref={desk} className="task-desk min-h-0 w-full" data-detail-open={detailOpen}>
      <div className="task-pane flex min-h-0 min-w-0 flex-col border-r">
        <TaskToolbar
          projects={catalog.projects}
          projectId={projectId}
          busy={busy}
          scope={scope}
          query={query}
          onQuery={(value) => {
            setSelected("");
            setQuery(value);
          }}
          mine={mine}
          onMine={() => {
            setSelected("");
            setMine(!mine);
          }}
          count={visible.length}
          onProject={(id) => {
            setQuery("");
            setMine(false);
            void loadTasks(id, true);
          }}
          pinned={navigation.pinned}
          canPin={navigation.canPin}
          onPin={navigation.togglePin}
          onRefresh={refresh}
          onSettings={onSettings}
          onScope={(next) => {
            setScope(next);
            setSelected("");
            setMobileDetail(false);
            setDetailDismissed(false);
          }}
        />
        {navigation.banner}
        <TaskList
          key={projectId}
          groups={groups}
          relations={relations}
          allRows={matching}
          rows={visible}
          message={message}
          retry={retry}
          filtered={filtered}
          selected={selected || taskId}
          onSelect={(id, trigger) => {
            rowTrigger.current = trigger ?? null;
            setHeadingFocusId("");
            showTask(id, rows);
          }}
        />
        <PanelFooter appearance={appearance} account={account} />
      </div>
      <TaskDetail
        key={JSON.stringify([projectId, taskId, linkRevision])}
        draftScope={draftScope}
        taskId={taskId}
        projectId={projectId}
        catalog={catalog}
        rows={rows}
        columns={[...columns, ...backlog]}
        onEditing={setEditing}
        onOpenTask={openLinkedTask}
        onLoaded={refreshRow}
        focusHeading={Boolean(taskId && headingFocusId === taskId)}
        openingLinkedTask={openingLinkedTask}
        mobileOpen={mobile && detailOpen}
        onBack={() => {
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
