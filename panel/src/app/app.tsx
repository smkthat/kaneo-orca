import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import kaneoIcon from "../../../vendor/kaneo/apps/web/public/favicon.svg";
import type {
  PanelState,
  ProjectRef,
  TaskColumn,
  TaskRelation,
  TaskRow,
} from "../../../plugin/src/protocol";
import { Settings } from "../features/settings/settings";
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
  const pendingEdit = useRef(false);
  const loadVersion = useRef(0);
  const appearance = useTheme(connection?.themeScope || "default");

  function receive(next: PanelState) {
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
            />
          )}
          {connection.connected && (
            <div className={settings ? "hidden" : "flex min-h-0 flex-1"}>
              <TaskDesk
                key={revision}
                initialProject={connection.projectId}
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
  initialProject,
  appearance,
  account,
  onSettings,
}: {
  initialProject: string;
  appearance: ReturnType<typeof useTheme>;
  account: string;
  onSettings: () => void;
}) {
  const [projects, setProjects] = useState<ProjectRef[]>([]);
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
  const [failed, setFailed] = useState<"projects" | { projectId: string; taskId?: string }>();
  const version = useRef(0);
  const desk = useRef<HTMLDivElement>(null);
  const mobile = useSyncExternalStore(subscribeWidth, () => narrow.matches);

  function start(message: string) {
    setBusy(true);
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
  }

  async function loadTasks(id: string, linkedTaskId?: string) {
    const current = start("Загрузка задач…");
    if (linkedTaskId) {
      openingLink.current = linkedTaskId;
      setOpeningLinkedTask(true);
    }
    try {
      if (id !== projectId) {
        const saved = await request("selectProject", { projectId: id });
        if (current !== version.current) return;
        setProjectId(saved.projectId);
      }
      void request("taskRelations", { projectId: id })
        .then(({ relations }) => {
          if (current === version.current) setRelations(relations);
        })
        .catch(() => undefined);
      const { tasks, columns, includeSubtasks } = await request("tasks", { projectId: id });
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
      setFailed({ projectId: id, taskId: linkedTaskId });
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
      const result = await request("projects");
      if (current !== version.current) return;
      setProjects(result.projects);
      const project = result.projects.find((entry) => entry.id === projectId) ?? result.projects[0];
      if (project) await loadTasks(project.id);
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
    };
  }, []);

  function showTask(id: string, entries: TaskRow[]) {
    const bucket = entries.find((task) => task.id === id)?.bucket;
    if (bucket) setScope(bucket);
    setSelected(id);
    setMobileDetail(true);
    setDetailDismissed(false);
  }

  function openLinkedTask(nextProject: string, id: string) {
    setQuery("");
    setMine(false);
    if (nextProject !== projectId) void loadTasks(nextProject, id);
    else {
      setHeadingFocusId(id);
      showTask(id, rows);
    }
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
  const visible = matching.filter(
    (task) =>
      task.bucket === scope &&
      (filtered || includeSubtasks || !relations.length || !task.isSubtask),
  );
  const task = selected
    ? rows.find((task) => task.id === selected)
    : !mobile
      ? visible[0]
      : undefined;
  const taskId = detailDismissed ? "" : selected || task?.id || "";
  const detailOpen = openingLinkedTask || (mobileDetail && !!taskId);
  const message =
    notice || (filtered && !visible.length ? "По этому фильтру задач не найдено." : "");
  const retry =
    failed === "projects"
      ? refresh
      : failed
        ? () => loadTasks(failed.projectId, failed.taskId)
        : undefined;
  const groups = scope === "backlog" ? (busy || failed ? [] : backlog) : columns;

  return (
    <div ref={desk} className="task-desk min-h-0 w-full" data-detail-open={detailOpen}>
      <div className="task-pane flex min-h-0 min-w-0 flex-col border-r">
        <TaskToolbar
          projects={projects}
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
            void loadTasks(id);
          }}
          onRefresh={refresh}
          onSettings={onSettings}
          onScope={(next) => {
            setScope(next);
            setSelected("");
            setMobileDetail(false);
            setDetailDismissed(false);
          }}
        />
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
        key={taskId}
        taskId={taskId}
        projectId={projectId}
        projects={projects}
        rows={rows}
        columns={columns}
        onOpenTask={openLinkedTask}
        column={task && [...columns, ...backlog].find((column) => column.id === task.status)}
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
