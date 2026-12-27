import { SectionHeader } from "@/components/task/sections/section-header";
import { TaskReferenceRow } from "@/components/task/sections/task-reference-row";
import { SubtaskProgressGlyph } from "@/components/task-chips/subtask-progress-glyph";
import { Badge } from "@/components/ui/badge";
import { Calendar, CircleAlert, History, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type {
  ActivityEntry,
  TaskColumn,
  TaskReference,
  TaskRow,
  TaskSupplement,
} from "../../../../plugin/src/protocol";
import { Status } from "../../app/controls";
import { request } from "../../integration/orca/bridge";
import { LinkedTrees } from "../worktree/linked-trees";
import { TaskMarkdown } from "./task-markdown";
import { columnIcon, TaskAssignee } from "./task-properties";

const kinds = {
  parent: { label: "Родитель", title: "Родительская задача", order: 0 },
  blocked_by: { label: "Блокер", title: "Связанная задача блокирует текущую", order: 1 },
  blocks: { label: "Блокирует", title: "Текущая задача блокирует связанную", order: 2 },
  related: { label: "Связана", title: "Связанная задача", order: 3 },
} as const;
const timestamp = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeStyle: "short" });

function Activity({
  entry,
  onExternal,
}: {
  entry: ActivityEntry;
  onExternal: (url: string) => void;
}) {
  const comment = entry.type === "comment";
  const created = ["create", "created", "task"].includes(entry.type);
  const icons = {
    priority_changed: CircleAlert,
    due_date_changed: Calendar,
    assignee_changed: UserRound,
    unassigned: UserRound,
  };
  const ActivityIcon = Object.hasOwn(icons, entry.type)
    ? icons[entry.type as keyof typeof icons]
    : History;
  const when = new Date(entry.createdAt);
  const time = Number.isFinite(when.getTime()) ? timestamp.format(when) : entry.createdAt;
  return (
    <li className="flex items-start gap-2.5 px-2 py-1 text-[13px] leading-5">
      <span className="flex min-h-5 w-4.5 shrink-0 items-center justify-center text-muted-foreground">
        {created || comment ? (
          <TaskAssignee
            task={{ assigned: true, assignee: entry.author, assigneeImage: entry.authorImage }}
            className="size-4.5"
          />
        ) : (
          <ActivityIcon aria-hidden className="size-3.5" />
        )}
      </span>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="font-medium text-foreground/85">{entry.author}</span>
        {!comment && <span className="ml-1 break-words text-muted-foreground">{entry.body}</span>}
        <time
          dateTime={entry.createdAt}
          className="ml-1.5 whitespace-nowrap text-xs text-muted-foreground/70"
        >
          {time}
        </time>
        {comment && (
          <TaskMarkdown
            content={entry.body}
            className="kaneo-comment-editor-prose mt-1 text-foreground/90"
            onOpen={onExternal}
          />
        )}
      </div>
    </li>
  );
}

export function TaskSections({
  taskId,
  creatingTree,
  onLinkEditing,
  projectId,
  rows,
  columns,
  onOpen,
  onExternal,
  actions,
}: {
  taskId: string;
  creatingTree: boolean;
  onLinkEditing: (active: boolean) => void;
  projectId: string;
  rows: TaskRow[];
  columns: TaskColumn[];
  onOpen: (projectId: string, taskId: string) => void;
  onExternal: (url: string) => void;
  actions?: ReactNode;
}) {
  const [loaded, setLoaded] = useState<{ attempt: number; data: TaskSupplement }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request(
      "taskSupplement",
      { taskId, projectId },
      { signal: controller.signal, timeoutMs: 60000 },
    )
      .catch((): TaskSupplement => ({ references: null, activity: null }))
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ attempt, data });
      });
    return () => {
      controller.abort();
    };
  }, [taskId, projectId, attempt]);

  function retry() {
    setAttempt((value) => value + 1);
  }

  const data = loaded?.data;
  const pending = loaded?.attempt !== attempt;
  const references = data?.references ?? [];
  const children = references
    .filter((reference) => reference.kind === "child")
    .sort((a, b) => a.key.localeCompare(b.key, "ru", { numeric: true }));
  const related = references
    .flatMap((reference) =>
      reference.kind === "child"
        ? []
        : [
            {
              reference,
              ...kinds[reference.kind],
            },
          ],
    )
    .sort((a, b) => a.order - b.order);
  const completed = children.filter((reference) => reference.completed).length;
  const boardRows = new Map(rows.map((row) => [row.id, row]));

  function render(reference: TaskReference, tag?: ReactNode) {
    const column =
      reference.projectId === projectId
        ? columns.find((c) => c.id === reference.status)
        : undefined;
    const status = column ?? {
      id: reference.status,
      name: reference.status,
      position: 0,
      icon: null,
      isFinal: reference.completed,
    };
    return (
      <TaskReferenceRow
        key={reference.id}
        displayId={reference.key}
        title={reference.title}
        done={reference.completed}
        tag={tag}
        onOpen={() => onOpen(reference.projectId, reference.taskId)}
        className={
          tag
            ? "task-reference task-reference-tagged max-sm:[&>span:nth-child(2)]:inline"
            : "task-reference max-sm:[&>span:nth-child(2)]:inline"
        }
        status={
          <span className="flex shrink-0 items-center" aria-label={status.name} title={status.name}>
            {columnIcon(status)}
          </span>
        }
        assignee={
          <TaskAssignee task={boardRows.get(reference.taskId) ?? reference} className="size-4.5" />
        }
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      <section aria-label="Подзадачи">
        <SectionHeader
          title="Подзадачи"
          meta={
            children.length > 0 && (
              <span
                className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground"
                aria-label={`Выполнено ${completed} из ${children.length}`}
              >
                <SubtaskProgressGlyph completed={completed} total={children.length} /> {completed}/
                {children.length}
              </span>
            )
          }
        />
        {!data?.references ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {pending ? "Загрузка подзадач…" : "Подзадачи недоступны."}
          </p>
        ) : children.length ? (
          children.map((reference) => render(reference))
        ) : (
          <p className="px-2 py-1 text-xs text-muted-foreground">Нет подзадач.</p>
        )}
      </section>
      <section aria-label="Связи">
        <SectionHeader title="Связи" />
        {!data?.references ? (
          <Status retry={pending ? undefined : retry}>
            {pending ? "Загрузка связей…" : "Не удалось загрузить связи."}
          </Status>
        ) : !related.length ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">Нет связанных задач.</p>
        ) : (
          related.map(({ reference, label, title }) =>
            render(
              reference,
              <Badge
                variant={reference.kind === "blocked_by" ? "error" : "secondary"}
                title={title}
                className="h-5 min-w-0 rounded px-1.5 text-[11px] sm:h-5 sm:text-[11px]"
                size="sm"
              >
                {label}
              </Badge>,
            ),
          )
        )}
      </section>
      <LinkedTrees projectId={projectId} taskId={taskId} creating={creatingTree} onEditing={onLinkEditing} />
      {actions}
      <section aria-label="Активность" className="border-t border-border/80 pt-4">
        <SectionHeader title="Активность" />
        {data?.activityWarning && (
          <Status retry={pending ? undefined : retry}>{data.activityWarning}</Status>
        )}
        {!data?.activity ? (
          <Status retry={pending ? undefined : retry}>
            {pending ? "Загрузка комментариев и событий…" : "Не удалось загрузить активность."}
          </Status>
        ) : !data.activity.length ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            Комментариев и событий пока нет.
          </p>
        ) : (
          <ol className="flex flex-col gap-1">
            {data.activity.map((entry) => (
              <Activity key={entry.id} entry={entry} onExternal={onExternal} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
