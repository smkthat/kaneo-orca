import DOMPurify from "dompurify";
import { marked } from "marked";
import {
  ArrowLeft,
  ExternalLink,
  GitBranch,
  Link,
  MessageSquareShare,
  UserRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ProjectRef, TaskCard } from "../../../../plugin/src/protocol";
import { IconButton, Status } from "../../app/controls";
import { describeError, httpUrl, request } from "../../integration/orca/bridge";
import { ChatForm } from "../chat/chat-form";
import { WorktreeForm } from "../worktree/worktree-form";
import { PriorityBadge, StatusIcon } from "./task-list";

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
  mobileOpen,
  onBack,
}: {
  taskId: string;
  projectId: string;
  projects: ProjectRef[];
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
  function close(message = "") {
    setAction(undefined);
    setFeedback(message);
    const trigger = action === "chat" ? chatButton : treeButton;
    requestAnimationFrame(() => trigger.current?.focus());
  }

  return (
    <section aria-label="Карточка задачи" className="min-w-0 overflow-y-auto">
      <div className="sticky top-0 z-10 flex min-h-11 flex-wrap items-center gap-1 border-b bg-background px-2.5 py-1.5">
        <IconButton ref={backButton} label="К списку задач" className="panel-back" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <span className="font-mono text-xs text-muted-foreground">
          {task?.key ?? "Карточка задачи"}
        </span>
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
        <div className="grid gap-4 p-3 sm:p-4">
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline">
              <StatusIcon status={task.status} />
              {task.statusName || task.status || "Без статуса"}
            </Badge>
            <Badge variant="outline">
              <UserRound />
              {task.assignee || "Без исполнителя"}
            </Badge>
            <PriorityBadge priority={task.priority} />
            {task.labels.map((label) => (
              <Badge key={label} variant="secondary">
                {label}
              </Badge>
            ))}
          </div>
          <h2 className="break-words text-xl font-semibold">{task.title}</h2>
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Описание</h3>
            {task.description?.trim() ? (
              <div
                className="task-markdown kaneo-comment-editor-prose min-w-0 overflow-x-auto break-words text-sm/relaxed"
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
            ) : (
              <p className="text-sm text-muted-foreground">Описание пока не добавлено.</p>
            )}
          </div>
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
