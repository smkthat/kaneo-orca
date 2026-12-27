import { useEffect, useId, useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PluginRequestOutput } from "orca";
import type { CreateWorktreeOptions } from "../../../../plugin/src/chat";
import type { ProjectLink } from "../../../../plugin/src/protocol";
import { Field, Picker, Status, type Choice } from "../../app/controls";
import { describeError, request } from "../../integration/orca/bridge";
import type { TaskActionProps } from "../chat/chat-form";
import { projectChoices, resolveTarget, taskBranch } from "../settings/project-links";
import { taskMessage } from "../../../../plugin/src/task-message";
import { useTaskDraft } from "../chat/task-drafts";
import { TaskExcerpt, TaskMessagePreview } from "../chat/task-excerpt";

const surfaces = [
  { id: "default", label: "По настройкам Orca" },
  { id: "chat", label: "Чат" },
  { id: "terminal", label: "Терминал" },
];
const setupOptions = [
  { id: "skip", label: "Пропустить" },
  { id: "inherit", label: "По настройкам проекта" },
  { id: "run", label: "Запустить" },
];

export function WorktreeForm({ connectionId, draftScope, projectId, catalog, task, onClose }: TaskActionProps) {
  const [context, setContext] = useState<{
    environments: Choice[];
    links: ProjectLink[];
    templates: PluginRequestOutput<"branchPattern">;
  }>();
  const [environment, setEnvironment] = useState("");
  const [options, setOptions] = useState<PluginRequestOutput<"worktreeOptions">>();
  const [repo, setRepo] = useState<string>();
  const [host, setHost] = useState("");
  const [parent, setParent] = useState("");
  const [name, setName] = useState((task.key + " " + task.title).slice(0, 160));
  const [editedBranch, setEditedBranch] = useState<string>();
  const [agent, setAgent] = useState("");
  const [base, setBase] = useState("");
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const {
    instruction: prompt,
    setInstruction: setPrompt,
    excerpt,
    setExcerpt,
    busy,
    unconfirmed,
    acknowledge,
    beginSubmit,
    clear,
  } = useTaskDraft(draftScope, projectId, task.id, "worktree");
  const [includeTask, setIncludeTask] = useState(false);
  const [surface, setSurface] = useState<CreateWorktreeOptions["surface"]>("");
  const [setup, setSetup] = useState<CreateWorktreeOptions["setup"]>("skip");
  const [feedback, setFeedback] = useState("Загружаем окружения Orca…");
  const [loadError, setLoadError] = useState<"environments" | "options">();
  const [environmentAttempt, setEnvironmentAttempt] = useState(0);
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const agentChoices = useId();
  const includeTaskId = useId();
  const slug = catalog.projects.find((project) => project.id === projectId)?.slug ?? "";

  useEffect(() => {
    let active = true;
    Promise.all([
      request("worktreeEnvironments"),
      request("projectLinks"),
      request("branchPattern", { projectId }),
    ])
      .then(([{ environments }, { links }, templates]) => {
        if (!active) return;
        setContext({ environments, links, templates });
        setEnvironment(environments[0]?.id ?? "");
        setFeedback(
          environments.length ? "Загружаем проекты Orca…" : "Нет доступных окружений Orca.",
        );
      })
      .catch((error) => {
        if (!active) return;
        setLoadError("environments");
        setFeedback(describeError(error, "Не удалось получить окружения Orca."));
      });
    return () => {
      active = false;
    };
  }, [environmentAttempt, projectId]);

  useEffect(() => {
    if (!environment) return;
    let active = true;
    request("worktreeOptions", { environment })
      .then((data) => {
        if (!active) return;
        setOptions(data);
        setFeedback(data.targets.length ? "" : "В этом окружении нет готовых Git-проектов.");
      })
      .catch((error) => {
        if (!active) return;
        setLoadError("options");
        setFeedback(describeError(error, "Не удалось получить проекты для этого окружения."));
      });
    return () => {
      active = false;
    };
  }, [environment, optionsAttempt]);

  function retryLoad() {
    setLoadError(undefined);
    if (loadError === "environments") {
      setFeedback("Загружаем окружения Orca…");
      setEnvironmentAttempt((value) => value + 1);
    } else {
      setFeedback("Загружаем проекты Orca…");
      setOptionsAttempt((value) => value + 1);
    }
  }

  const repoChoices = projectChoices([
    ...new Map(
      options?.targets.map((target) => [
        target.projectId,
        { id: target.projectId, label: target.label },
      ]),
    ).values(),
  ]);
  const links = environment === "local" ? context?.links ?? [] : [];
  const selectedRepo = resolveTarget(projectId, links, repoChoices, repo);
  const linked = links.find((link) => link.kaneoId === projectId);
  const missingLink = options && linked && !repoChoices.some((row) => row.id === linked.orcaId);
  const hosts = options?.targets.filter((target) => target.projectId === selectedRepo) ?? [];
  const selectedHost = host
    ? hosts.find((row) => row.id === host)
    : hosts.length === 1 && repo
      ? hosts[0]
      : hosts.find((row) => row.hostId === "local");
  const parents = selectedHost
    ? (options?.parents.filter(
        (row) =>
          row.hostId === selectedHost.hostId &&
          (row.projectId === selectedHost.projectId ||
            Boolean(selectedHost.repoId && row.repoId === selectedHost.repoId)),
      ) ?? [])
    : [];
  const selectedParent = parents.some((row) => row.id === parent) ? parent : "";
  const missingParent = !!parent && !selectedParent;
  const branch = editedBranch ?? (context ? taskBranch(task, slug, context.templates) : "");
  const startsAgent = Boolean(agent.trim());
  const withTask = startsAgent && includeTask;
  const staleExcerpt = Boolean(
    withTask && excerpt && !task.description?.replace(/\r\n?/g, "\n").includes(excerpt),
  );
  const preview = withTask ? taskMessage(task, prompt, excerpt) : prompt.trim();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedHost || missingParent || !name.trim() || busy || unconfirmed || staleExcerpt) return;
    const finish = beginSubmit();
    if (!finish) return;
    setFeedback("Orca создаёт рабочее дерево…");
    try {
      const result = await request(
        "createWorktree",
        {
          connectionId,
          projectId,
          taskId: task.id,
          orcaProjectId: selectedHost.projectId,
          expectedKey: task.key,
          expectedUrl: task.url,
          excerpt: withTask ? excerpt : "",
          environment,
          setupId: selectedHost.id,
          name,
          branch,
          base,
          source,
          note,
          parent: selectedParent,
          setup,
          agent,
          surface: startsAgent ? surface : "",
          model: startsAgent ? model : "",
          effort: startsAgent ? effort : "",
          prompt: startsAgent ? prompt : "",
          activate: true,
          includeTask: withTask,
        },
        { timeoutMs: 120000 },
      );
      if ("unconfirmed" in result) {
        setFeedback("");
        finish(false, result.message);
        return;
      }
      if (startsAgent && preview && !result.promptDelivered) {
        finish({ text: preview, notice: result.message });
      } else {
        finish(true);
      }
      onClose(result.message);
    } catch (error) {
      const message = describeError(
        error,
        "Проверьте в Orca, создалось ли дерево, прежде чем повторять.",
      );
      if (/timeout|timed out|истекло|превышено время/i.test(message)) {
        setFeedback("");
        finish(false, "Время ожидания истекло. Проверьте деревья и агента в Orca перед повтором.");
      } else {
        finish(false);
        setFeedback(message);
      }
    }
  }

  return (
    <form className="grid gap-3 rounded-lg border p-3" onSubmit={submit}>
      <h3 className="font-semibold">Создать рабочее дерево</h3>
      {(context?.environments.length ?? 0) > 1 && (
        <Picker
          label="Окружение Orca"
          options={context?.environments}
          value={environment}
          disabled={busy}
          onChange={(next) => {
            setRepo("");
            setHost("");
            setParent("");
            setOptions(undefined);
            setLoadError(undefined);
            setFeedback("Загружаем проекты Orca…");
            setEnvironment(next);
          }}
        />
      )}
      <div className="grid grid-cols-1 gap-3 @min-[26rem]/task-detail:grid-cols-2">
        <Picker
          label="Проект"
          options={repoChoices}
          value={selectedRepo}
          disabled={busy}
          placeholder="Выберите проект"
          onChange={(next) => {
            setRepo(next);
            setHost("");
            setParent("");
          }}
        />
        <Picker
          label="Запустить на"
          options={hosts.map((row) => ({ id: row.id, label: row.hostLabel }))}
          value={selectedHost?.id ?? ""}
          disabled={busy}
          placeholder={selectedRepo ? "Выберите хост" : "Сначала выберите проект"}
          onChange={(next) => {
            setHost(next);
            setParent("");
          }}
        />
      </div>
      {repo && !selectedRepo && options && (
        <Status>Выбранный проект недоступен. Выберите проект заново.</Status>
      )}
      {host && !selectedHost && selectedRepo && (
        <Status>Выбранный хост недоступен. Выберите хост заново.</Status>
      )}
      {missingParent && (
        <Status>Выберите родительское дерево заново или укажите «Нет» в разделе «Дополнительно».</Status>
      )}
      {missingLink && repo === undefined && (
        <Status>
          <span>
            Привязанный проект <code className="break-all">{linked.orcaId}</code> недоступен.
            Выберите проект вручную или смените окружение.
          </span>
        </Status>
      )}
      <Field label="Название рабочего дерева">
        {(id) => (
          <Input
            id={id}
            maxLength={160}
            required
            value={name}
            disabled={busy}
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Базовая ветка">
        {(id) => (
          <Input
            id={id}
            maxLength={160}
            value={base}
            disabled={busy}
            spellCheck={false}
            placeholder="По умолчанию для проекта"
            onChange={(event) => setBase(event.target.value)}
          />
        )}
      </Field>
      <Field label="Связанная задача или PR">
        {(id) => (
          <Input
            id={id}
            maxLength={2000}
            value={source}
            disabled={busy}
            placeholder="Ссылка, #123 или ключ Jira"
            onChange={(event) => setSource(event.target.value)}
          />
        )}
      </Field>
      <Field label="Агент">
        {(id) => (
          <Input
            nativeInput
            id={id}
            list={agentChoices}
            maxLength={100}
            value={agent}
            disabled={busy}
            placeholder="Без агента"
            onChange={(event) => setAgent(event.target.value)}
          />
        )}
      </Field>
      <datalist id={agentChoices}>
        {options?.agents.map((row) => (
          <option key={row.id} value={row.id}>
            {row.label}
          </option>
        ))}
      </datalist>
      {startsAgent && (
        <>
          <Picker
            label="Режим агента"
            options={surfaces}
            value={surface || "default"}
            disabled={busy}
            onChange={(value) => setSurface(value === "chat" || value === "terminal" ? value : "")}
          />
          <div className="grid grid-cols-1 gap-3 @min-[26rem]/task-detail:grid-cols-2">
            <Field label="ID модели">
              {(id) => (
                <Input
                  id={id}
                  maxLength={200}
                  value={model}
                  disabled={busy}
                  onChange={(event) => setModel(event.target.value)}
                />
              )}
            </Field>
            <Field label="Усилие">
              {(id) => (
                <Input
                  id={id}
                  maxLength={100}
                  value={effort}
                  disabled={busy}
                  onChange={(event) => setEffort(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Первое сообщение">
            {(id) => (
              <Textarea
                id={id}
                maxLength={8000}
                value={prompt}
                disabled={busy}
                onChange={(event) => setPrompt(event.target.value)}
              />
            )}
          </Field>
          <label htmlFor={includeTaskId} className="flex items-center gap-2 text-sm">
            <Checkbox
              id={includeTaskId}
              checked={includeTask}
              disabled={busy}
              onCheckedChange={setIncludeTask}
            />
            Передать номер и ссылку на задачу
          </label>
          {includeTask && (
            <TaskExcerpt task={task} value={excerpt} onChange={setExcerpt} disabled={busy} />
          )}
          {preview && <TaskMessagePreview message={preview} />}
        </>
      )}
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-2 rounded-md py-1 text-sm font-medium">
          Дополнительно <ChevronDown className="size-4 group-data-panel-open:rotate-180" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="grid gap-3 px-px py-2">
            <Field label="Новая ветка">
              {(id) => (
                <Input
                  id={id}
                  maxLength={160}
                  value={branch}
                  disabled={busy}
                  spellCheck={false}
                  placeholder="Авто"
                  onChange={(event) => setEditedBranch(event.target.value)}
                />
              )}
            </Field>
            <Picker
              label="Вложить в рабочее дерево"
              options={[{ id: "none", label: "Нет" }, ...parents]}
              value={missingParent ? "" : selectedParent || "none"}
              disabled={busy || (!parents.length && !missingParent)}
              onChange={(next) => setParent(next === "none" ? "" : next)}
            />
            <Field label="Заметка">
              {(id) => (
                <Textarea
                  id={id}
                  value={note}
                  maxLength={4000}
                  disabled={busy}
                  onChange={(event) => setNote(event.target.value)}
                />
              )}
            </Field>
            <Picker
              label="Скрипт подготовки проекта"
              options={setupOptions}
              value={setup}
              disabled={busy}
              onChange={(next) => setSetup(next === "inherit" || next === "run" ? next : "skip")}
            />
            <p className="text-sm text-muted-foreground">
              Выгрузка <span className="font-medium text-foreground">Полная</span>
            </p>
          </div>
        </CollapsiblePanel>
      </Collapsible>
      {unconfirmed && (
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          <Status>{unconfirmed}</Status>
          <Button type="button" variant="outline" onClick={acknowledge}>
            Я проверил рабочие деревья
          </Button>
        </div>
      )}
      {feedback && <Status retry={loadError ? retryLoad : undefined}>{feedback}</Status>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          loading={busy}
          disabled={
            busy || !!unconfirmed || !selectedHost || missingParent || !name.trim() || staleExcerpt
          }
        >
          {startsAgent ? "Создать и запустить" : "Создать"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            clear();
            onClose();
          }}
        >
          Отмена
        </Button>
      </div>
    </form>
  );
}
