import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import type { PanelState, ProjectLink, ProjectRef } from "../../../../plugin/src/protocol";
import { Field, IconButton, Picker, projectGroups, Status, type Choice } from "../../app/controls";
import { describeError, request } from "../../integration/orca/bridge";
import { themeChoices, type useTheme } from "../../theme/theme";
import { defaultPattern, idToken, resolveLink } from "./project-links";

export function Settings({
  connection,
  onBack,
  onConnection,
  appearance,
}: {
  connection: PanelState;
  onBack: () => void;
  onConnection: (action: () => Promise<PanelState>) => Promise<void>;
  appearance: ReturnType<typeof useTheme>;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      apiUrl: String(data.get("apiUrl") ?? "").trim(),
      webUrl: String(data.get("webUrl") ?? "").trim(),
      apiKey: String(data.get("apiKey") ?? "").trim(),
    };
    (form.elements.namedItem("apiKey") as HTMLInputElement).value = "";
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
    <section aria-label="Настройки" className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        {connection.connected && (
          <IconButton label="К задачам" onClick={onBack}>
            <ArrowLeft />
          </IconButton>
        )}
        <h1 className="font-semibold">Настройки</h1>
      </header>
      <Tabs defaultValue="connection" className="mx-auto max-w-xl p-3 sm:p-5">
        <TabsList aria-label="Раздел настроек" className="flex-wrap">
          <TabsTab value="connection">Подключение</TabsTab>
          {connection.connected && <TabsTab value="links">Привязки проектов</TabsTab>}
          <TabsTab value="appearance">Оформление</TabsTab>
        </TabsList>
        <TabsPanel value="connection" className="mt-4 grid gap-3">
          {connection.connected ? (
            <>
              <div className="min-w-0">
                <p className="font-medium">{connection.account || "Подключено"}</p>
                <p className="break-all text-sm text-muted-foreground">{connection.webUrl}</p>
              </div>
              <div>
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => run(() => request("disconnect"), "Отключаем аккаунт…")}
                >
                  Отключить аккаунт
                </Button>
              </div>
            </>
          ) : (
            <form onSubmit={submit} autoComplete="off" className="grid gap-3">
              <Field label="Адрес API">
                {(id) => (
                  <Input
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
                <Button type="submit" disabled={busy}>
                  Подключить
                </Button>
              </div>
            </form>
          )}
          {feedback && <Status>{feedback}</Status>}
        </TabsPanel>
        {connection.connected && (
          <TabsPanel value="links" className="mt-4">
            <ProjectLinks />
          </TabsPanel>
        )}
        <TabsPanel value="appearance" className="mt-4 grid gap-2">
          <Picker
            label="Тема Kaneo"
            options={themeChoices}
            value={appearance.theme}
            onChange={appearance.change}
          />
          {appearance.error && <Status>{appearance.error}</Status>}
        </TabsPanel>
      </Tabs>
    </section>
  );
}

function ProjectLinks() {
  const [data, setData] = useState<{
    projects: ProjectRef[];
    orca: Choice[];
    links: ProjectLink[];
  }>();
  const [editor, setEditor] = useState<ProjectLink>();
  const [feedback, setFeedback] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const patternInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    Promise.all([request("projects"), request("orcaProjects"), request("projectLinks")])
      .then(([{ projects }, { projects: orca }, { links }]) => {
        if (active) setData({ projects, orca, links });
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
  const { projects, orca, links } = data;

  function draft(kaneoId: string): ProjectLink {
    const link = resolveLink(kaneoId, projects, orca, links);
    return { kaneoId, orcaId: link?.orcaId ?? "", pattern: link?.pattern ?? defaultPattern };
  }

  async function save(action: () => Promise<{ links: ProjectLink[] }>) {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const result = await action();
      setData({ projects, orca, links: result.links });
      setEditor(undefined);
    } catch (error) {
      setFeedback(describeError(error, "Не удалось изменить привязку."));
    } finally {
      setBusy(false);
    }
  }

  const rows = projects.flatMap((project) => {
    const link = resolveLink(project.id, projects, orca, links);
    return link ? [{ project, link }] : [];
  });
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Привязки проектов</h2>
        <IconButton
          label="Добавить привязку"
          variant="outline"
          disabled={!projects.length || !orca.length || busy}
          onClick={() => {
            setFeedback("");
            setEditor(draft(""));
          }}
        >
          <Plus />
        </IconButton>
      </div>
      <p className="text-sm text-muted-foreground">
        Проекты с одинаковыми названиями связываются автоматически. Ручная привязка имеет приоритет.
      </p>
      {!orca.length && <Status>В Orca пока нет проектов.</Status>}
      {rows.length ? (
        <ul className="divide-y rounded-lg border">
          {rows.map(({ project, link }) => (
            <li key={project.id} className="flex items-center justify-between gap-2 p-2.5">
              <div className="min-w-0">
                <p className="break-words text-sm">
                  {project.name} →{" "}
                  {orca.find((row) => row.id === link.orcaId)?.label ?? "Проект Orca недоступен"}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {!links.some((row) => row.kaneoId === project.id) && (
                    <Badge variant="secondary">auto</Badge>
                  )}
                  <code className="break-all text-xs text-muted-foreground">{link.pattern}</code>
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                aria-label={`Изменить привязку ${project.name}`}
                onClick={() => {
                  setFeedback("");
                  setEditor(draft(project.id));
                }}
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
          className="grid gap-3 rounded-lg border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (editor.kaneoId && editor.orcaId)
              void save(() => request("saveProjectLink", editor));
          }}
        >
          <Picker
            label="Проект Kaneo"
            value={editor.kaneoId}
            disabled={busy}
            groups={projectGroups(projects)}
            onChange={(id) => setEditor(draft(id))}
          />
          <Picker
            label="Проект Orca"
            value={editor.orcaId}
            disabled={busy}
            options={orca}
            onChange={(orcaId) => setEditor({ ...editor, orcaId })}
          />
          <Field label="Шаблон ветки">
            {(id) => (
              <Input
                id={id}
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
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !editor.kaneoId || !editor.orcaId}>
              Сохранить
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setEditor(undefined)}>
              Отмена
            </Button>
            {links.some((link) => link.kaneoId === editor.kaneoId) && (
              <Button
                variant="ghost"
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
