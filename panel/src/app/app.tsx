import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Settings2 } from "lucide-react";
import kaneoIcon from "../../../vendor/kaneo/apps/web/public/favicon.svg";
import type { PanelState, ProjectRef, TaskRow } from "../../../plugin/src/protocol";
import { Settings } from "../features/settings/settings";
import { TaskDetail } from "../features/tasks/task-detail";
import { TaskList } from "../features/tasks/task-list";
import { describeError, request } from "../integration/orca/bridge";
import { useTheme } from "../theme/theme";
import { IconButton, Status } from "./controls";

const narrow = matchMedia("(max-width: 620px)");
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
    <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <header className="flex min-h-11 shrink-0 items-center gap-2 border-b px-3 py-1.5">
        <img src={kaneoIcon} alt="" className="size-5 rounded-sm" />
        <span className="text-sm font-semibold">Kaneo</span>
        {connection?.connected && !settings && (
          <IconButton label="Настройки" className="ml-auto" onClick={() => setSettings(true)}>
            <Settings2 />
          </IconButton>
        )}
      </header>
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
              onBack={() => setSettings(false)}
              onConnection={change}
              appearance={appearance}
            />
          )}
          {connection.connected && (
            <div className={settings ? "hidden" : "flex min-h-0 flex-1"}>
              <TaskDesk key={revision} initialProject={connection.projectId} />
            </div>
          )}
        </>
      )}
      {connection && (
        <footer className="flex min-h-7 shrink-0 items-center gap-2 border-t px-3 text-xs text-muted-foreground">
          <span
            aria-hidden
            className={
              connection.connected
                ? "size-1.5 rounded-full bg-success-foreground"
                : "size-1.5 rounded-full bg-muted-foreground"
            }
          />
          <span className="truncate">
            {connection.connected ? connection.account || "Подключено" : "Kaneo не подключён"}
          </span>
        </footer>
      )}
    </main>
  );
}

function TaskDesk({ initialProject }: { initialProject: string }) {
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [projectId, setProjectId] = useState(initialProject);
  const [rows, setRows] = useState<TaskRow[]>([]);
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const [selected, setSelected] = useState("");
  const [mobileDetail, setMobileDetail] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("Загрузка проектов…");
  const [failed, setFailed] = useState<"projects" | { projectId: string }>();
  const version = useRef(0);
  const desk = useRef<HTMLDivElement>(null);
  const mobile = useSyncExternalStore(subscribeWidth, () => narrow.matches);

  function start(message: string) {
    setBusy(true);
    setNotice(message);
    setFailed(undefined);
    setRows([]);
    setSelected("");
    setMobileDetail(false);
    return ++version.current;
  }

  async function loadTasks(id: string) {
    const current = start("Загрузка задач…");
    try {
      if (id !== projectId) {
        const saved = await request("selectProject", { projectId: id });
        if (current !== version.current) return;
        setProjectId(saved.projectId);
      }
      const { tasks } = await request("tasks", { projectId: id });
      if (current !== version.current) return;
      setRows(tasks);
      setNotice(tasks.length ? "" : "В проекте пока нет задач.");
    } catch (error) {
      if (current !== version.current) return;
      setFailed({ projectId: id });
      setNotice(describeError(error, "Не удалось загрузить задачи."));
    } finally {
      if (current === version.current) setBusy(false);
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

  const search = query.trim().toLocaleLowerCase();
  const visible = rows.filter(
    (task) =>
      (!mine || task.mine) && (task.key + " " + task.title).toLocaleLowerCase().includes(search),
  );
  const taskId = visible.some((task) => task.id === selected)
    ? selected
    : !mobile
      ? (visible[0]?.id ?? "")
      : "";
  const detailOpen = mobileDetail && !!taskId;
  const message =
    notice || (!visible.length && rows.length ? "По этому фильтру задач не найдено." : "");
  const retry =
    failed === "projects" ? refresh : failed ? () => loadTasks(failed.projectId) : undefined;

  return (
    <div ref={desk} className="task-desk min-h-0 w-full" data-detail-open={detailOpen}>
      <TaskList
        projects={projects}
        projectId={projectId}
        busy={busy}
        message={message}
        retry={retry}
        onProject={(id) => {
          setQuery("");
          setMine(false);
          void loadTasks(id);
        }}
        onRefresh={refresh}
        query={query}
        onQuery={setQuery}
        mine={mine}
        onMine={() => setMine(!mine)}
        rows={visible}
        selected={taskId}
        onSelect={(id) => {
          setSelected(id);
          setMobileDetail(true);
        }}
      />
      <TaskDetail
        key={taskId}
        taskId={taskId}
        projectId={projectId}
        projects={projects}
        mobileOpen={mobile && detailOpen}
        onBack={() => {
          setMobileDetail(false);
          requestAnimationFrame(() =>
            desk.current?.querySelector<HTMLButtonElement>('aside [aria-current="true"]')?.focus(),
          );
        }}
      />
    </div>
  );
}
