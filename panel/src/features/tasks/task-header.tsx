import { renderMarkdown } from "../../../../plugin/src/task-markdown";
import { taskBranch } from "../settings/project-links";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuGroupLabel,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@/components/ui/menu";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronsUpDown,
  Copy,
  Ellipsis,
  FileText,
  GitBranch,
  Hash,
  Link2,
  Star,
} from "lucide-react";
import { useEffect, useRef, useState, type Ref } from "react";
import type { ProjectRef, TaskCard, TaskRow } from "../../../../plugin/src/protocol";
import { IconButton } from "../../app/controls";
import { copyText } from "../../integration/orca/clipboard";
import { httpUrl, request } from "../../integration/orca/bridge";

const iconClass = "size-7 text-muted-foreground hover:text-foreground [&_svg]:size-[15px]";
const mac = /Mac|iPhone|iPad/i.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl";

const shortcuts = [
  { id: "id", label: "Копировать номер", icon: Hash, code: "Period", caps: [mod, "."] },
  {
    id: "title",
    label: "Копировать название",
    icon: Copy,
    code: "Quote",
    shift: true,
    caps: [mod, "⇧", "'"],
  },
  {
    id: "markdown",
    label: "Копировать Markdown",
    icon: FileText,
    code: "KeyC",
    alt: true,
    caps: [mod, mac ? "⌥" : "Alt", "C"],
  },
  {
    id: "url",
    label: "Скопировать ссылку",
    icon: Link2,
    code: "Comma",
    shift: true,
    caps: [mod, "⇧", ","],
  },
  {
    id: "branch",
    label: "Скопировать имя ветки",
    icon: GitBranch,
    code: "Period",
    shift: true,
    caps: [mod, "⇧", "."],
  },
] as const;
type CopyKind = (typeof shortcuts)[number]["id"];

export function TaskHeader({
  task,
  project,
  rows,
  favorite,
  onFavorite,
  backRef,
  onBack,
  onSelect,
  onExternal,
  onFeedback,
  feedback,
}: {
  task?: TaskCard;
  project?: ProjectRef;
  rows: TaskRow[];
  favorite: boolean;
  onFavorite?: () => void;
  backRef: Ref<HTMLButtonElement>;
  onBack: () => void;
  onSelect: (id: string) => void;
  onExternal: (url: string) => void;
  onFeedback: (message: string) => void;
  feedback: string;
}) {
  const header = useRef<HTMLElement>(null);
  const [copying, setCopying] = useState(false);
  const url = task ? httpUrl(task.url) : "";

  async function copy(kind: CopyKind) {
    if (!task || !project || copying) return;
    setCopying(true);
    try {
      let text = {
        id: task.key,
        title: task.title,
        url,
        markdown: renderMarkdown(task),
        branch: "",
      }[kind];
      if (kind === "branch") {
        const templates = await request("branchPattern", { projectId: project.id });
        text = taskBranch(task, project.slug, templates);
      }
      if (!text) {
        onFeedback("У задачи пока нет номера для имени ветки.");
        return;
      }
      await copyText(text, kind === "url" ? { projectId: project.id, taskId: task.id } : undefined);
      onFeedback(
        {
          id: "Номер задачи скопирован.",
          title: "Название скопировано.",
          url: "Ссылка скопирована.",
          markdown: "Задача скопирована как Markdown.",
          branch: "Имя ветки скопировано.",
        }[kind],
      );
    } catch {
      onFeedback("Не удалось скопировать.");
    } finally {
      setCopying(false);
    }
  }

  useEffect(() => {
    if (!task) return;
    const handle = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
        copying ||
        !project ||
        !header.current?.getClientRects().length ||
        !(event.target instanceof Node && header.current.parentElement?.contains(event.target)) ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
      const shortcut = shortcuts.find(
        (binding) =>
          binding.code === event.code &&
          "shift" in binding === event.shiftKey &&
          "alt" in binding === event.altKey,
      );
      if (!shortcut || (shortcut.id === "url" && !url)) return;
      event.preventDefault();
      void copy(shortcut.id);
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [task, project, copying, url, onFeedback]);

  return (
    <header
      ref={header}
      className="sticky top-0 z-10 flex h-11 shrink-0 items-center justify-between gap-1 border-b border-border/80 bg-card px-2"
    >
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <IconButton ref={backRef} label="К списку задач" className={iconClass} onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <span className="h-4 w-px shrink-0 bg-border/80" aria-hidden />
        {project && (
          <>
            <button
              type="button"
              className="max-w-40 min-w-0 cursor-pointer truncate text-left text-xs hover:underline"
              onClick={onBack}
            >
              {project.name}
            </button>
            {task && (
              <span aria-hidden className="text-xs text-foreground/70">
                /
              </span>
            )}
          </>
        )}
        {task && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Переключить задачу"
                  className="h-7 max-w-32 justify-between gap-1.5 px-1.5 text-xs sm:max-w-56 sm:px-2"
                />
              }
            >
              <span className="truncate text-left">{task.key}</span>
              <ChevronsUpDown aria-hidden className="size-3.5 text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup align="start" className="w-80 max-w-[calc(100vw-16px)]">
              <MenuGroup>
                <MenuGroupLabel className="text-[11px] uppercase tracking-wide">
                  Задачи
                </MenuGroupLabel>
              </MenuGroup>
              <MenuSeparator />
              <MenuGroup>
                {rows.map((row) => (
                  <MenuItem
                    key={row.id}
                    disabled={row.id === task.id}
                    onClick={() => onSelect(row.id)}
                    className="h-7 min-h-7 text-[13px] sm:min-h-7 sm:text-[13px]"
                  >
                    <span className="min-w-0 truncate">
                      <span className="mr-2 font-mono text-xs text-muted-foreground">
                        {row.key}
                      </span>
                      {row.title}
                    </span>
                  </MenuItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        )}
        {!project && !task && (
          <span className="truncate text-xs text-muted-foreground">Карточка задачи</span>
        )}
      </div>
      {task && (
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <IconButton
            label={favorite ? "Убрать из избранного" : "Добавить в избранное"}
            className={iconClass}
            aria-pressed={favorite}
            disabled={!onFavorite}
            onClick={onFavorite}
          >
            <Star className={favorite ? "fill-current" : ""} />
          </IconButton>
          {url && window.orca?.shell && (
            <IconButton
              label="Открыть в Kaneo"
              className={iconClass}
              onClick={() => onExternal(url)}
            >
              <ArrowUpRight />
            </IconButton>
          )}
          {url && (
            <IconButton
              label="Скопировать ссылку"
              className={iconClass}
              disabled={copying}
              onClick={() => copy("url")}
            >
              <Link2 />
            </IconButton>
          )}
          <IconButton
            label="Скопировать имя ветки"
            className={iconClass}
            disabled={copying}
            onClick={() => copy("branch")}
          >
            <GitBranch />
          </IconButton>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Другие действия"
                  className={iconClass + " data-popup-open:bg-accent"}
                />
              }
            >
              <Ellipsis />
            </MenuTrigger>
            <MenuPopup align="end" className="w-64 max-w-[calc(100vw-12px)]">
              {shortcuts.slice(0, 3).map(({ id, label, icon: Icon, caps }) => (
                <MenuItem
                  key={id}
                  disabled={copying}
                  onClick={() => copy(id)}
                  className="min-h-7 gap-1.5 px-2 py-1 text-[13px] leading-4 sm:min-h-7 sm:text-[13px]"
                >
                  <Icon aria-hidden className="size-3.5" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
                  <MenuShortcut>
                    <span className="inline-flex items-center gap-0.5" aria-hidden>
                      {caps.map((cap) => (
                        <Kbd
                          key={cap}
                          size="sm"
                          tone="muted"
                          className="h-4 min-w-4 px-0.5 text-[10px]"
                        >
                          {cap}
                        </Kbd>
                      ))}
                    </span>
                  </MenuShortcut>
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
      )}
      <div
        role="status"
        className={
          feedback
            ? "pointer-events-none absolute top-full right-2 mt-1 max-w-[calc(100%-1rem)] rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm"
            : "sr-only"
        }
      >
        {feedback}
      </div>
    </header>
  );
}
