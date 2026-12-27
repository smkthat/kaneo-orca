import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import type {
  FollowMode,
  LinkCatalog,
  PanelState,
  ProjectLink,
  WorkflowChange,
  WorkflowPreferences,
} from "../../../../plugin/src/protocol";
import { Field, IconButton, Picker, projectGroups, Status, type Choice } from "../../app/controls";
import { segmentedGroupClass, segmentedItemClass } from "../../app/segmented-control";
import { describeError, request } from "../../integration/orca/bridge";
import { idToken, linkDraft, projectChoices, projectMode, type ProjectCatalog } from "./project-links";

const compactButton = "h-7 px-2.5 text-xs sm:h-7 sm:text-xs";
const compactInput = "h-7 [&_[data-slot=input]]:h-full [&_[data-slot=input]]:text-[13px]";
const settingsContent = "mx-auto w-full min-w-0 max-w-xl px-3 py-3 sm:px-4";

export function Settings({
  initialTab,
  connection,
  onBack,
  onConnection,
  onLinksChanged,
}: {
  initialTab: "connection" | "links";
  connection: PanelState;
  onBack: () => void;
  onConnection: (action: () => Promise<PanelState>) => Promise<void>;
  onLinksChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = {
      apiUrl: String(data.get("apiUrl") ?? "").trim(),
      webUrl: String(data.get("webUrl") ?? "").trim(),
      apiKey: String(data.get("apiKey") ?? "").trim(),
    };
    await run(() => request("connect", input), "Проверяем подключение…", input.apiKey);
  }

  async function run(action: () => Promise<PanelState>, progress: string, key = "") {
    if (busy) return;
    setBusy(true);
    setFeedback(progress);
    try {
      await onConnection(action);
    } catch (error) {
      const message = describeError(error, "Не удалось изменить подключение.");
      setFeedback(key ? message.replaceAll(key, "•••") : message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Настройки" className="panel-scroll flex-1 text-[13px]">
      <Tabs
        defaultValue={initialTab}
        className="gap-0 [&_[data-slot=label]]:text-xs [&_[role=status]]:text-xs"
      >
        <header className="sticky top-0 z-10 bg-background">
          <div className="flex h-10 items-center gap-1 border-b border-border/80 px-2">
            {connection.connected && (
              <IconButton label="К задачам" className="size-7" onClick={onBack}>
                <ArrowLeft className="size-4" />
              </IconButton>
            )}
            <h1 className="px-1 text-sm font-medium">Настройки</h1>
          </div>
          {connection.connected && (
            <div className="flex min-h-10 items-center border-b border-border/80 px-2 py-1">
              <TabsList
                aria-label="Раздел настроек"
                className={cn(
                  segmentedGroupClass,
                  "[&_[data-slot=tab-indicator]]:bg-accent [&_[data-slot=tab-indicator]]:shadow-xs/5 dark:[&_[data-slot=tab-indicator]]:bg-accent",
                )}
              >
                <TabsTab
                  value="connection"
                  className={cn(segmentedItemClass, "grow-0 border-0 sm:h-full sm:text-xs")}
                >
                  Подключение
                </TabsTab>
                <TabsTab
                  value="links"
                  className={cn(segmentedItemClass, "grow-0 border-0 sm:h-full sm:text-xs")}
                >
                  Привязки проектов
                </TabsTab>
              </TabsList>
            </div>
          )}
        </header>
        <TabsPanel value="connection" className={cn(settingsContent, "grid grid-cols-1 gap-2.5")}>
          {connection.connected ? (
            <>
              <div className="min-w-0">
                <p className="font-medium">{connection.account || "Подключено"}</p>
                <p className="break-all text-xs text-muted-foreground">{connection.webUrl}</p>
              </div>
              <div>
                <Button
                  disabled={busy}
                  variant="outline"
                  size="xs"
                  className={compactButton}
                  onClick={() => run(() => request("disconnect"), "Отключаем аккаунт…")}
                >
                  Отключить аккаунт
                </Button>
              </div>
            </>
          ) : (
            <form onSubmit={submit} autoComplete="off" className="grid grid-cols-1 gap-2.5">
              <Field label="Адрес API">
                {(id) => (
                  <Input
                    size="sm"
                    className={compactInput}
                    id={id}
                    name="apiUrl"
                    type="url"
                    required
                    disabled={busy}
                    defaultValue={connection.apiUrl}
                    placeholder="https://kaneo.example/api"
                    spellCheck={false}
                  />
                )}
              </Field>
              <Field label="Адрес веб-приложения">
                {(id) => (
                  <Input
                    size="sm"
                    className={compactInput}
                    id={id}
                    name="webUrl"
                    type="url"
                    required
                    disabled={busy}
                    defaultValue={connection.webUrl}
                    placeholder="https://kaneo.example"
                    spellCheck={false}
                  />
                )}
              </Field>
              <Field label="API-ключ">
                {(id) => (
                  <Input
                    size="sm"
                    className={compactInput}
                    id={id}
                    name="apiKey"
                    type="password"
                    required
                    disabled={busy}
                    autoComplete="off"
                  />
                )}
              </Field>
              <div>
                <Button type="submit" size="xs" className={compactButton} disabled={busy}>
                  Подключить
                </Button>
              </div>
            </form>
          )}
          {feedback && <Status>{feedback}</Status>}
        </TabsPanel>
        {connection.connected && (
          <TabsPanel value="links" className={settingsContent}>
            <ProjectLinks initialProject={connection.projectId} onChange={onLinksChanged} />
          </TabsPanel>
        )}
      </Tabs>
    </section>
  );
}

async function loadOrcaChoices() {
  try {
    const { projects, warning } = await request("orcaProjects");
    return { orca: projectChoices(projects), orcaWarning: warning ?? "" };
  } catch (error) {
    return { orca: [], orcaWarning: describeError(error, "Не удалось получить проекты Orca.") };
  }
}

function ProjectLinks({ initialProject, onChange }: { initialProject: string; onChange: () => void }) {
  const [data, setData] = useState<{
    catalog: ProjectCatalog;
    orca: Choice[];
    saved: LinkCatalog;
    orcaWarning: string;
  }>();
  const [editor, setEditor] = useState<ProjectLink>();
  const [feedback, setFeedback] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const patternInput = useRef<HTMLInputElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const editorTitleId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([request("projects"), loadOrcaChoices(), request("projectLinks")])
      .then(([catalog, choices, saved]) => {
        if (active) setData({ catalog, ...choices, saved });
      })
      .catch((error) => {
        if (active) setFeedback(describeError(error, "Не удалось загрузить привязки."));
      });
    return () => {
      active = false;
    };
  }, [retry]);

  if (!data)
    return feedback ? (
      <Status
        retry={() => {
          setFeedback("");
          setRetry(retry + 1);
        }}
      >
        {feedback}
      </Status>
    ) : (
      <Status>Загружаем проекты…</Status>
    );
  const { catalog, orca, orcaWarning, saved } = data;
  const { links, revision } = saved;
  const projects = projectChoices(
    catalog.projects.map((project) => ({ ...project, label: project.name })),
  ).map((project) => ({ ...project, name: project.label }));
  const available = projects.filter((project) => !links.some((link) => link.kaneoId === project.id));
  const existing = links.find((link) => link.kaneoId === editor?.kaneoId);
  const canSave =
    editor &&
    projects.some((project) => project.id === editor.kaneoId) &&
    orca.some((project) => project.id === editor.orcaId);

  async function retryOrca() {
    setBusy(true);
    const choices = await loadOrcaChoices();
    setData((current) => current && { ...current, ...choices });
    setBusy(false);
  }

  function openEditor(kaneoId: string, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    setFeedback("");
    setEditor(linkDraft(kaneoId, links));
    requestAnimationFrame(() => editorHeading.current?.focus());
  }

  function closeEditor() {
    setEditor(undefined);
    requestAnimationFrame(() => {
      const target = editorTrigger.current;
      (target?.isConnected ? target : addButton.current)?.focus();
    });
  }

  async function save(action: () => Promise<LinkCatalog>) {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const result = await action();
      setData({ catalog, orca, orcaWarning, saved: result });
      onChange();
      closeEditor();
    } catch (error) {
      const message = describeError(error, "Не удалось изменить привязку.");
      const latest = await request("projectLinks").catch(() => undefined);
      if (latest && latest.revision !== revision) {
        setData({ catalog, orca, orcaWarning, saved: latest });
        setFeedback("Привязки изменились. Список обновлён. Проверьте выбор перед сохранением.");
        onChange();
      } else {
        setFeedback(message);
      }
    } finally {
      setBusy(false);
    }
  }

  const kaneoName = (id: string) =>
    projects.find((row) => row.id === id)?.name ?? "Недоступен · " + id;
  const orcaName = (id: string) => orca.find((row) => row.id === id)?.label ?? "Недоступен · " + id;
  return (
    <div className="grid grid-cols-1 gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Привязки проектов</h2>
        <IconButton
          ref={addButton}
          label="Добавить привязку"
          className="size-7"
          disabled={!available.length || !orca.length || busy || !!editor}
          onClick={(event) => openEditor("", event.currentTarget)}
        >
          <Plus className="size-4" />
        </IconButton>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Привязка задаёт проект Orca для чатов и рабочих деревьев. Режим переключения задаётся отдельно.
      </p>
      {orcaWarning ? (
        <Status retry={busy ? undefined : retryOrca}>{orcaWarning}</Status>
      ) : (
        !orca.length && <Status>В Orca пока нет проектов.</Status>
      )}
      {catalog.warning && <Status>{catalog.warning}</Status>}
      {links.length ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/80 bg-card">
          {links.map((link) => (
            <li key={link.kaneoId} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <div className="min-w-0">
                <p className="[overflow-wrap:anywhere]">
                  {kaneoName(link.kaneoId)} → {orcaName(link.orcaId)}
                </p>
                <code className="break-all text-xs text-muted-foreground">
                  {link.pattern || "Шаблон Kaneo или task/{id}"}
                </code>
              </div>
              <Button
                size="xs"
                className={compactButton}
                variant="ghost"
                disabled={busy || !!editor}
                aria-label={`Изменить привязку ${kaneoName(link.kaneoId)}`}
                onClick={(event) => openEditor(link.kaneoId, event.currentTarget)}
              >
                Изменить
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <Status>Привязок пока нет.</Status>
      )}
      {editor && (
        <form
          aria-labelledby={editorTitleId}
          autoComplete="off"
          className="grid grid-cols-1 gap-2.5 rounded-lg border border-border/80 bg-card p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) {
              const input = { ...editor, pattern: editor.pattern.trim(), revision };
              void save(() => request("saveProjectLink", input));
            }
          }}
        >
          <h3 ref={editorHeading} id={editorTitleId} tabIndex={-1} className="font-medium">
            Настроить привязку
          </h3>
          <Picker
            size="sm"
            label="Проект Kaneo"
            value={editor.kaneoId}
            disabled={busy || !!existing}
            groups={projectGroups(existing ? projects : available)}
            placeholder={editor.kaneoId ? kaneoName(editor.kaneoId) : "Выберите проект"}
            onChange={(id) => setEditor(linkDraft(id, links))}
          />
          {existing && (
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              Сейчас привязан {orcaName(existing.orcaId)}. Выберите проект Orca для сохранения.
            </p>
          )}
          <Picker
            size="sm"
            label="Проект Orca"
            value={editor.orcaId}
            disabled={busy || !editor.kaneoId}
            options={orca}
            placeholder="Выберите проект"
            onChange={(orcaId) => setEditor({ ...editor, orcaId })}
          />
          <Field label="Шаблон ветки">
            {(id) => (
              <Input
                size="sm"
                className={compactInput}
                id={id}
                name="branchPattern"
                value={editor.pattern}
                placeholder="Шаблон Kaneo или task/{id}"
                maxLength={100}
                spellCheck={false}
                ref={patternInput}
                disabled={busy}
                onChange={(event) => setEditor({ ...editor, pattern: event.target.value })}
              />
            )}
          </Field>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge
              variant="secondary"
              size="sm"
              className="h-5 px-1.5 sm:h-5"
              render={
                <button type="button" disabled={busy} aria-label="Вставить {id} в конец шаблона" />
              }
              onClick={() => {
                setEditor({
                  ...editor,
                  pattern:
                    editor.pattern.replaceAll(idToken, "").slice(0, 100 - idToken.length) + idToken,
                });
                patternInput.current?.focus();
              }}
            >
              id
            </Badge>
            <span>
              Ключ задачи, например <code>infra-2</code>
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="submit"
              size="xs"
              className={compactButton}
              disabled={busy || !canSave}
            >
              Сохранить
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className={compactButton}
              disabled={busy}
              onClick={closeEditor}
            >
              Отмена
            </Button>
            {existing && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className={compactButton}
                disabled={busy}
                onClick={() =>
                  save(() => request("removeProjectLink", { kaneoId: editor.kaneoId, revision }))
                }
              >
                Удалить ручную привязку
              </Button>
            )}
          </div>
        </form>
      )}
      {feedback && <Status>{feedback}</Status>}
      <WorkflowSettings
        initialProject={initialProject}
        projects={projects}
        kaneoName={kaneoName}
        orcaName={orcaName}
      />
    </div>
  );
}

const followModes: { id: FollowMode; label: string }[] = [
  { id: "ask", label: "Спрашивать" },
  { id: "follow", label: "Переключать автоматически" },
  { id: "stay", label: "Оставаться в текущем проекте" },
];

function WorkflowSettings({
  initialProject,
  projects,
  kaneoName,
  orcaName,
}: {
  initialProject: string;
  projects: ProjectCatalog["projects"];
  kaneoName: (id: string) => string;
  orcaName: (id: string) => string;
}) {
  const [preferences, setPreferences] = useState<WorkflowPreferences>();
  const pendingRead = useRef<AbortController | null>(null);
  const [projectId, setProjectId] = useState(
    projects.some((project) => project.id === initialProject) ? initialProject : "",
  );
  const [loadError, setLoadError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function refresh() {
      pendingRead.current?.abort();
      const controller = new AbortController();
      pendingRead.current = controller;
      const { signal } = controller;
      request("workflowPreferences", undefined, { signal })
        .then((result) => {
          if (signal.aborted) return;
          setLoadError("");
          setPreferences(result);
        })
        .catch((error) => {
          if (!signal.aborted) setLoadError(describeError(error, "Не удалось загрузить настройки."));
        });
    }
    const subscription = window.orca?.plugin?.on("workflow.changed", refresh);
    refresh();
    return () => {
      subscription?.dispose();
      pendingRead.current?.abort();
    };
  }, [retry]);

  async function update(change: WorkflowChange) {
    if (!preferences || busy) return;
    pendingRead.current?.abort();
    setBusy(true);
    setFeedback("");
    const revision = preferences.revision;
    try {
      const saved = await request("updateWorkflow", { revision, change });
      setLoadError("");
      setPreferences((current) => current?.revision === revision ? saved : current);
    } catch (error) {
      const latest = await request("workflowPreferences").catch(() => undefined);
      if (latest) {
        setLoadError("");
        setPreferences((current) => current?.revision === revision ? latest : current);
      }
      setFeedback(
        latest && latest.revision !== revision
          ? "Настройки изменились. Проверьте обновлённые значения и повторите выбор."
          : describeError(error, "Не удалось изменить настройки переключения."),
      );
    } finally {
      setBusy(false);
    }
  }

  if (!preferences) {
    return loadError ? (
      <Status
        retry={() => {
          setLoadError("");
          setRetry((value) => value + 1);
        }}
      >
        {loadError}
      </Status>
    ) : (
      <Status>Загружаем настройки переключения…</Status>
    );
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-2.5 border-t border-border/80 pt-3">
      <h2 className="text-sm font-medium">Переключение проектов</h2>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Что делать при переходе в рабочее дерево Orca, связанное с другим проектом Kaneo?
      </p>
      <Picker
        size="sm"
        label="Общий режим"
        options={followModes}
        disabled={busy}
        value={preferences.mode}
        onChange={(id) => {
          const mode = followModes.find((item) => item.id === id);
          if (mode) void update({ kind: "mode", mode: mode.id });
        }}
      />
      <Picker
        size="sm"
        label="Проект для переключения"
        groups={projectGroups(projects)}
        disabled={busy}
        value={projectId}
        placeholder="Выберите проект Kaneo"
        onChange={setProjectId}
      />
      <Picker
        size="sm"
        label="Режим проекта"
        options={[{ id: "inherit", label: "Наследовать общий режим" }, ...followModes]}
        disabled={busy || !projectId}
        value={projectId ? projectMode(preferences.overrides, projectId) : ""}
        placeholder="Сначала выберите проект"
        onChange={(id) => {
          const mode = id === "inherit" ? id : followModes.find((item) => item.id === id)?.id;
          if (projectId && mode) void update({ kind: "override", projectId, mode });
        }}
      />
      {preferences.dismissed.length > 0 && (
        <>
          <h3 className="font-medium">Скрытые предложения привязки</h3>
          <ul className="divide-y divide-border/60 rounded-lg border border-border/80 bg-card">
            {preferences.dismissed.map(({ kaneoId, orcaId }) => (
              <li
                key={JSON.stringify([kaneoId, orcaId])}
                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {kaneoName(kaneoId)} → {orcaName(orcaId)}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className={compactButton}
                  disabled={busy}
                  onClick={() => update({ kind: "reset", kaneoId, orcaId })}
                >
                  Показать снова
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {loadError && <Status>{loadError}</Status>}
      {feedback && <Status>{feedback}</Status>}
      <div className="grid gap-2 border-t border-border/80 pt-3">
        <Picker
          size="sm"
          label="Отображение рабочих деревьев"
          value={preferences.treeLayout}
          disabled={busy}
          options={[
            { id: "rows", label: "Строки" },
            { id: "chips", label: "Чипы" },
          ]}
          onChange={(layout) => {
            if (layout === "rows" || layout === "chips") void update({ kind: "treeLayout", layout });
          }}
        />
        <p className="text-xs text-muted-foreground">
          Для всех карточек этого аккаунта на текущем сервере Kaneo.
        </p>
      </div>
    </section>
  );
}
