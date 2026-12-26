import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import type { PanelState, ProjectLink } from "../../../../plugin/src/protocol";
import { Field, IconButton, Picker, projectGroups, Status, type Choice } from "../../app/controls";
import { segmentedGroupClass, segmentedItemClass } from "../../app/segmented-control";
import { describeError, request } from "../../integration/orca/bridge";
import { defaultPattern, idToken, resolveLink, type ProjectCatalog } from "./project-links";

const compactButton = "h-7 px-2.5 text-xs sm:h-7 sm:text-xs";
const compactInput = "h-7 [&_[data-slot=input]]:h-full [&_[data-slot=input]]:text-[13px]";
const settingsContent = "mx-auto w-full min-w-0 max-w-xl px-3 py-3 sm:px-4";

export function Settings({
  connection,
  onBack,
  onConnection,
  onLinksChanged,
}: {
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
        defaultValue="connection"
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
            <ProjectLinks onChange={onLinksChanged} />
          </TabsPanel>
        )}
      </Tabs>
    </section>
  );
}

function ProjectLinks({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<{
    catalog: ProjectCatalog;
    orca: Choice[];
    links: ProjectLink[];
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
    Promise.all([request("projects"), request("orcaProjects"), request("projectLinks")])
      .then(([catalog, { projects: orca }, { links }]) => {
        if (active) setData({ catalog, orca, links });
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
  const { catalog, orca, links } = data;
  const { projects } = catalog;

  function draft(kaneoId: string): ProjectLink {
    const link = resolveLink(kaneoId, catalog, orca, links);
    return { kaneoId, orcaId: link?.orcaId ?? "", pattern: link?.pattern ?? defaultPattern };
  }

  function openEditor(kaneoId: string, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    setFeedback("");
    setEditor(draft(kaneoId));
    requestAnimationFrame(() => editorHeading.current?.focus());
  }

  function closeEditor() {
    setEditor(undefined);
    requestAnimationFrame(() => {
      const target = editorTrigger.current;
      (target?.isConnected ? target : addButton.current)?.focus();
    });
  }

  async function save(action: () => Promise<{ links: ProjectLink[] }>) {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const result = await action();
      setData({ catalog, orca, links: result.links });
      onChange();
      closeEditor();
    } catch (error) {
      setFeedback(describeError(error, "Не удалось изменить привязку."));
    } finally {
      setBusy(false);
    }
  }

  const rows = projects.flatMap((project) => {
    const link = resolveLink(project.id, catalog, orca, links);
    return link ? [{ project, link }] : [];
  });
  return (
    <div className="grid grid-cols-1 gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Привязки проектов</h2>
        <IconButton
          ref={addButton}
          label="Добавить привязку"
          className="size-7"
          disabled={!projects.length || !orca.length || busy}
          onClick={(event) => openEditor("", event.currentTarget)}
        >
          <Plus className="size-4" />
        </IconButton>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Автоматическая привязка работает при единственном совпадении названия в обеих системах.
        Ручная привязка имеет приоритет.
      </p>
      {!orca.length && <Status>В Orca пока нет проектов.</Status>}
      {catalog.warning && <Status>{catalog.warning}</Status>}
      {rows.length ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/80 bg-card">
          {rows.map(({ project, link }) => (
            <li key={project.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <div className="min-w-0">
                <p className="break-words">
                  {project.name} →{" "}
                  {orca.find((row) => row.id === link.orcaId)?.label ?? "Проект Orca недоступен"}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  {!links.some((row) => row.kaneoId === project.id) && (
                    <Badge variant="secondary" size="sm" className="px-1.5">
                      auto
                    </Badge>
                  )}
                  <code className="break-all text-xs text-muted-foreground">
                    {links.some((row) => row.kaneoId === project.id)
                      ? link.pattern
                      : "Шаблон Kaneo или task/{id}"}
                  </code>
                </div>
              </div>
              <Button
                size="xs"
                className={compactButton}
                variant="ghost"
                disabled={busy}
                aria-label={`Изменить привязку ${project.name}`}
                onClick={(event) => openEditor(project.id, event.currentTarget)}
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
            if (editor.kaneoId && editor.orcaId)
              void save(() => request("saveProjectLink", editor));
          }}
        >
          <h3 ref={editorHeading} id={editorTitleId} tabIndex={-1} className="font-medium">
            Настроить привязку
          </h3>
          <Picker
            size="sm"
            label="Проект Kaneo"
            value={editor.kaneoId}
            disabled={busy}
            groups={projectGroups(projects)}
            onChange={(id) => setEditor(draft(id))}
          />
          <Picker
            size="sm"
            label="Проект Orca"
            value={editor.orcaId}
            disabled={busy}
            options={orca}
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
                required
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
              disabled={busy || !editor.kaneoId || !editor.orcaId}
            >
              Сохранить
            </Button>
            <Button
              variant="outline"
              size="xs"
              className={compactButton}
              disabled={busy}
              onClick={closeEditor}
            >
              Отмена
            </Button>
            {links.some((link) => link.kaneoId === editor.kaneoId) && (
              <Button
                variant="ghost"
                size="xs"
                className={compactButton}
                disabled={busy}
                onClick={() =>
                  save(() => request("removeProjectLink", { kaneoId: editor.kaneoId }))
                }
              >
                Удалить ручную привязку
              </Button>
            )}
          </div>
        </form>
      )}
      {feedback && <Status>{feedback}</Status>}
    </div>
  );
}
