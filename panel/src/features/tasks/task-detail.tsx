import { CalendarDays, GitBranch, MessageSquareShare, Tag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { propertyChipClass } from "@/components/custom-fields/property-chip-class";
import { cn } from "@/lib/cn";
import type { ProjectRef, TaskCard, TaskColumn, TaskRow } from "../../../../plugin/src/protocol";
import { IconButton, Status } from "../../app/controls";
import { describeError, httpUrl, request } from "../../integration/orca/bridge";
import { ChatForm } from "../chat/chat-form";
import { WorktreeForm } from "../worktree/worktree-form";
import {
  columnIcon,
  PriorityGlyph,
  priorityName,
  TaskAssignee,
  TaskLabel,
} from "./task-properties";

import { TaskHeader } from "./task-header";
import { TaskMarkdown } from "./task-markdown";
import { TaskSections } from "./task-sections";

const detailChip = cn(
  propertyChipClass,
  "h-8 bg-accent/30 text-foreground hover:bg-accent/30 [&_svg]:size-3.5 [&_svg]:shrink-0",
);
const dueDateFormatter = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
});

export function TaskDetail({
  taskId,
  projectId,
  projects,
  column,
  columns,
  rows,
  onOpenTask,
  mobileOpen,
  focusHeading = false,
  openingLinkedTask = false,
  onBack,
}: {
  taskId: string;
  projectId: string;
  projects: ProjectRef[];
  column?: TaskColumn;
  columns: TaskColumn[];
  rows: TaskRow[];
  onOpenTask: (projectId: string, taskId: string) => void;
  mobileOpen: boolean;
  focusHeading?: boolean;
  openingLinkedTask?: boolean;
  onBack: () => void;
}) {
  const [task, setTask] = useState<TaskCard>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<"chat" | "worktree">();
  const [feedback, setFeedback] = useState("");
  const [headerFeedback, setHeaderFeedback] = useState("");
  const formArea = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const treeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (mobileOpen && !focusHeading && !openingLinkedTask) {
      backButton.current?.focus({ preventScroll: true });
    }
  }, [mobileOpen, focusHeading, openingLinkedTask]);

  useEffect(() => {
    if (focusHeading && !openingLinkedTask && task?.id === taskId) {
      heading.current?.focus();
    }
  }, [focusHeading, openingLinkedTask, task?.id, taskId]);

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    request("detail", { taskId, projectId })
      .then(({ task }) => {
        if (active) setTask(task);
      })
      .catch((error) => {
        if (active) setError(describeError(error, "Не удалось загрузить задачу."));
      });
    return () => {
      active = false;
    };
  }, [taskId, projectId, attempt]);

  useEffect(() => {
    if (action) formArea.current?.focus();
  }, [action]);

  useEffect(() => {
    if (!headerFeedback) return;
    const timeout = window.setTimeout(() => setHeaderFeedback(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [headerFeedback]);

  async function open(value: string) {
    const url = httpUrl(value);
    if (!url || !window.orca?.shell) return;
    try {
      const result = await window.orca.shell.openExternal(url);
      if (result.reason === "consent-unavailable")
        setHeaderFeedback("Вернитесь в окно Orca и откройте ссылку ещё раз.");
    } catch (error) {
      setHeaderFeedback(describeError(error, "Не удалось открыть ссылку."));
    }
  }

  const project = projects.find(({ id }) => id === projectId);
  const statusName = column?.name || task?.statusName || task?.status || "Без статуса";
  const statusColumn = column ?? {
    id: task?.status ?? "",
    name: statusName,
    icon: null,
    isFinal: false,
    position: 0,
  };
  const dueDate = task?.dueDate ? new Date(task.dueDate) : null;
  const labels =
    task?.labelDetails ?? task?.labels.map((name) => ({ id: name, name, color: "" })) ?? [];
  function close(message = "") {
    setAction(undefined);
    setFeedback(message);
    const trigger = action === "chat" ? chatButton : treeButton;
    requestAnimationFrame(() => trigger.current?.focus());
  }

  return (
    <section aria-label="Карточка задачи" className="task-detail panel-scroll min-w-0">
      <TaskHeader
        task={openingLinkedTask ? undefined : task}
        project={project}
        rows={rows}
        backRef={backButton}
        onBack={onBack}
        onSelect={(id) => onOpenTask(projectId, id)}
        onExternal={open}
        onFeedback={setHeaderFeedback}
        feedback={headerFeedback}
      />
      {openingLinkedTask || !task ? (
        <div className="p-3">
          <Status
            retry={
              !openingLinkedTask && error
                ? () => {
                    setError("");
                    setAttempt((value) => value + 1);
                  }
                : undefined
            }
          >
            {openingLinkedTask
              ? "Открываем связанную задачу…"
              : error || (taskId ? "Загрузка задачи…" : "Выберите задачу в списке.")}
          </Status>
        </div>
      ) : (
        <div className="min-w-0 px-[clamp(0.75rem,4cqi,2.25rem)] pt-5 pb-10 lg:pt-7">
          <h2
            ref={heading}
            tabIndex={-1}
            className="scroll-mt-12 break-words pb-4 font-heading font-semibold text-2xl text-foreground leading-[1.25] tracking-[-0.02em]"
          >
            {task.title}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5 pb-5">
            <span className={detailChip}>
              {columnIcon(statusColumn)}
              <span className="truncate">{statusName}</span>
            </span>
            <span className={detailChip}>
              <PriorityGlyph priority={task.priority} />
              <span className="truncate">{priorityName(task.priority)}</span>
            </span>
            <span className={cn(detailChip, "pl-1.5")}>
              <TaskAssignee task={task} />
              <span className={cn("max-w-32 truncate", !task.assignee && "text-muted-foreground")}>
                {task.assignee || "Без исполнителя"}
              </span>
            </span>
            {dueDate && Number.isFinite(dueDate.getTime()) && (
              <span className={detailChip} aria-label="Срок">
                <CalendarDays aria-hidden className="text-muted-foreground" />
                <time dateTime={task.dueDate ?? undefined}>{dueDateFormatter.format(dueDate)}</time>
              </span>
            )}
            <span className={cn(detailChip, "h-auto min-h-8 py-1")}>
              {labels.length > 0 ? (
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  {labels.map((label) => (
                    <TaskLabel key={label.id} label={label} />
                  ))}
                </span>
              ) : (
                <>
                  <Tag aria-hidden className="text-muted-foreground" />
                  <span className="truncate text-muted-foreground">Метки</span>
                </>
              )}
            </span>
          </div>
          {task.description?.trim() ? (
            <div className="kaneo-tiptap-content">
              <TaskMarkdown
                label="Описание"
                content={task.description}
                className="ProseMirror"
                onOpen={open}
              />
            </div>
          ) : (
            <p className="pb-6 text-sm text-muted-foreground">Описание пока не добавлено.</p>
          )}
          <TaskSections
            taskId={taskId}
            projectId={projectId}
            rows={rows}
            columns={columns}
            onOpen={onOpenTask}
            onExternal={open}
            actions={
              <div className="grid grid-cols-1 gap-2">
                {action ? (
                  <div ref={formArea} tabIndex={-1} className="outline-none">
                    {action === "chat" ? (
                      <ChatForm {...{ projectId, task, projects }} onClose={close} />
                    ) : (
                      <WorktreeForm {...{ projectId, task, projects }} onClose={close} />
                    )}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <IconButton
                      ref={chatButton}
                      label="Отправить в чат"
                      variant="outline"
                      onClick={() => {
                        setFeedback("");
                        setAction("chat");
                      }}
                    >
                      <MessageSquareShare />
                    </IconButton>
                    <IconButton
                      ref={treeButton}
                      label="Создать рабочее дерево"
                      variant="outline"
                      onClick={() => {
                        setFeedback("");
                        setAction("worktree");
                      }}
                    >
                      <GitBranch />
                    </IconButton>
                  </div>
                )}
                {feedback && <Status>{feedback}</Status>}
              </div>
            }
          />
        </div>
      )}
    </section>
  );
}
