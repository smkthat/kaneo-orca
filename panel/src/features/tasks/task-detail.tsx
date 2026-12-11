import DOMPurify from "dompurify";
import { marked } from "marked";
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Link,
  MessageSquareShare,
  Tag,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { propertyChipClass } from "@/components/custom-fields/property-chip-class";
import projectIcons from "@/constants/project-icons";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import type { ProjectRef, TaskCard, TaskColumn } from "../../../../plugin/src/protocol";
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

const detailChip = cn(
  propertyChipClass,
  "h-8 bg-accent/30 text-foreground hover:bg-accent/30 [&_svg]:size-3.5 [&_svg]:shrink-0",
);
const dueDateFormatter = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
});

function safeMarkdown(description: string) {
  const parsed = marked.parse(description, { async: false });
  const clean = DOMPurify.sanitize(parsed, {
    USE_PROFILES: { html: true },
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: [
      "img",
      "video",
      "audio",
      "source",
      "picture",
      "form",
      "button",
      "style",
      "iframe",
    ],
    FORBID_ATTR: ["style", "id", "name", "target", "download", "ping"],
  });
  const fragment = document.createElement("div");
  fragment.append(clean);
  for (const input of fragment.querySelectorAll("input")) {
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  for (const link of fragment.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.dataset.href = httpUrl(link.getAttribute("href") ?? "");
    link.removeAttribute("href");
    if (link.dataset.href && window.orca?.shell) {
      link.setAttribute("role", "link");
      link.tabIndex = 0;
    }
  }
  return fragment.innerHTML;
}

export function TaskDetail({
  taskId,
  projectId,
  projects,
  column,
  mobileOpen,
  onBack,
}: {
  taskId: string;
  projectId: string;
  projects: ProjectRef[];
  column?: TaskColumn;
  mobileOpen: boolean;
  onBack: () => void;
}) {
  const [task, setTask] = useState<TaskCard>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<"chat" | "worktree">();
  const [feedback, setFeedback] = useState("");
  const [copying, setCopying] = useState(false);
  const formArea = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const treeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (mobileOpen) backButton.current?.focus({ preventScroll: true });
  }, [mobileOpen]);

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

  async function open(value: string) {
    const url = httpUrl(value);
    if (!url || !window.orca?.shell) return;
    try {
      const result = await window.orca.shell.openExternal(url);
      if (result.reason === "consent-unavailable")
        setFeedback("Вернитесь в окно Orca и откройте ссылку ещё раз.");
    } catch (error) {
      setFeedback(describeError(error, "Не удалось открыть ссылку."));
    }
  }

  async function copy(url: string) {
    setCopying(true);
    try {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        await request("copyLink", { taskId, projectId });
      }
      setFeedback("Ссылка скопирована.");
    } catch {
      setFeedback("Не удалось скопировать ссылку.");
    } finally {
      setCopying(false);
    }
  }

  const url = task ? httpUrl(task.url) : "";
  const project = projects.find(({ id }) => id === projectId);
  const projectIcon = project?.icon;
  const ProjectIcon =
    projectIcon && Object.hasOwn(projectIcons, projectIcon)
      ? projectIcons[projectIcon as keyof typeof projectIcons]
      : projectIcons.Layout;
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
    <section aria-label="Карточка задачи" className="min-w-0 overflow-y-auto">
      <div className="sticky top-0 z-10 flex min-h-11 flex-wrap items-center gap-1 border-b border-border bg-background px-2 sm:min-h-12 sm:gap-2 sm:pr-2.5 sm:pl-5">
        <IconButton ref={backButton} label="К списку задач" className="panel-back" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          {project && (
            <>
              <ProjectIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium text-[13px] text-muted-foreground">
                {project.name}
              </span>
              {task && (
                <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground/60" />
              )}
            </>
          )}
          {task && (
            <span className="shrink-0 font-medium font-mono text-foreground text-xs">
              {task.key}
            </span>
          )}
          {!project && !task && (
            <span className="text-muted-foreground text-xs">Карточка задачи</span>
          )}
        </div>
        {url && (
          <div className="ml-auto flex items-center gap-1">
            {window.orca?.shell && (
              <Button variant="ghost" size="sm" onClick={() => open(url)}>
                <ExternalLink />
                Открыть в Kaneo
              </Button>
            )}
            <IconButton label="Скопировать ссылку" disabled={copying} onClick={() => copy(url)}>
              <Link />
            </IconButton>
          </div>
        )}
      </div>
      {!task ? (
        <div className="p-3">
          <Status
            retry={
              error
                ? () => {
                    setError("");
                    setAttempt(attempt + 1);
                  }
                : undefined
            }
          >
            {error || (taskId ? "Загрузка задачи…" : "Выберите задачу в списке.")}
          </Status>
        </div>
      ) : (
        <div className="min-w-0 px-5 pt-5 pb-10 lg:px-9 lg:pt-7">
          <h2 className="break-words pb-4 font-heading font-semibold text-2xl text-foreground leading-[1.25] tracking-[-0.02em]">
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
              <div
                aria-label="Описание"
                className="task-markdown ProseMirror min-w-0 overflow-x-auto break-words"
                dangerouslySetInnerHTML={{ __html: safeMarkdown(task.description) }}
                onClick={(event) => {
                  const link = (event.target as Element).closest("a[data-href]");
                  if (link instanceof HTMLElement) void open(link.dataset.href ?? "");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.target instanceof HTMLAnchorElement)
                    void open(event.target.dataset.href ?? "");
                }}
              />
            </div>
          ) : (
            <p className="pb-6 text-sm text-muted-foreground">Описание пока не добавлено.</p>
          )}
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
      )}
    </section>
  );
}
