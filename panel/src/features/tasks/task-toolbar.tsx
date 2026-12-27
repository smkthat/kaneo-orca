import { Select as SelectPrimitive } from "@base-ui/react/select";
import { ChevronsUpDown, Pin, PinOff, RefreshCw, Search, Settings2, UserRound, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
} from "@/components/ui/select";
import projectIcons from "@/constants/project-icons";
import { cn } from "@/lib/cn";
import type { ProjectRef } from "../../../../plugin/src/protocol";
import { IconButton, projectGroups } from "../../app/controls";
import { segmentedGroupClass, segmentedItemClass } from "../../app/segmented-control";

export type TaskScope = "tasks" | "backlog" | "all";

const scopes = [
  { id: "tasks", label: "Задачи" },
  { id: "backlog", label: "Бэклог" },
  { id: "all", label: "Все" },
] as const;

function ProjectIcon({ name }: { name?: string | null }) {
  const Icon =
    name && Object.hasOwn(projectIcons, name)
      ? projectIcons[name as keyof typeof projectIcons]
      : projectIcons.Layout;

  return <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />;
}

export function TaskToolbar({
  projects,
  projectId,
  onProject,
  onRefresh,
  pinned,
  canPin,
  onPin,
  busy,
  scope,
  onScope,
  count,
  query,
  onQuery,
  mine,
  onMine,
  onSettings,
}: {
  projects: ProjectRef[];
  projectId: string;
  onProject: (id: string) => void;
  pinned: boolean;
  canPin: boolean;
  onPin: () => void;
  onRefresh: () => void;
  busy: boolean;
  scope: TaskScope;
  onScope: (scope: TaskScope) => void;
  count: number;
  query: string;
  onQuery: (text: string) => void;
  mine: boolean;
  onMine: () => void;
  onSettings: () => void;
}) {
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const project = projectsById.get(projectId);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchVisible = searchOpen || query !== "";
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  function openSearch() {
    setSearchOpen(true);
    inputRef.current?.focus();
  }

  return (
    <header className="shrink-0">
      <div className="flex h-10 min-w-0 items-center gap-1 border-b border-border/80 px-2">
        <Select
          items={projects.map((entry) => ({ value: entry.id, label: entry.name }))}
          value={project?.id ?? null}
          disabled={busy || pinned || projects.length === 0}
          onValueChange={(id) => {
            if (id && id !== projectId) onProject(id);
          }}
        >
          <SelectPrimitive.Trigger
            aria-label="Проект"
            title={project?.name}
            render={
              <Button
                variant="ghost"
                size="xs"
                className="h-7 min-w-0 max-w-full shrink justify-start gap-2 px-2 text-xs sm:h-7"
              />
            }
          >
            <ProjectIcon name={project?.icon} />
            <span className="min-w-0 truncate">{project?.name ?? "Выберите проект"}</span>
            <ChevronsUpDown aria-hidden="true" className="size-3 shrink-0 text-foreground/70" />
          </SelectPrimitive.Trigger>
          <SelectPopup alignItemWithTrigger={false} className="w-64 max-w-[calc(100vw-16px)]">
            {projectGroups(projects).map((group) => (
              <SelectGroup key={group.id}>
                <SelectGroupLabel>{group.label}</SelectGroupLabel>
                {group.items.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id} className="text-xs sm:text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <ProjectIcon name={projectsById.get(entry.id)?.icon} />
                      <span className="truncate">{entry.label}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectPopup>
        </Select>
        <IconButton
          label={pinned ? "Открепить проект" : "Закрепить проект"}
          className={cn("ml-auto size-7", pinned && "bg-accent text-foreground")}
          aria-pressed={pinned}
          disabled={busy || !canPin}
          onClick={onPin}
        >
          {pinned ? <PinOff aria-hidden="true" className="size-4" /> : <Pin aria-hidden="true" className="size-4" />}
        </IconButton>
        <IconButton
          label="Обновить список"
          className="size-7"
          disabled={busy}
          onClick={onRefresh}
        >
          <RefreshCw aria-hidden="true" className="size-4" />
        </IconButton>
        <IconButton label="Настройки" className="size-7" onClick={onSettings}>
          <Settings2 aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
      <div className="flex min-h-10 items-center gap-1 border-b border-border/80 px-2 @max-[23rem]/task-pane:flex-wrap @max-[23rem]/task-pane:py-1.5">
        <nav aria-label="Область задач" className={segmentedGroupClass}>
          {scopes.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              disabled={busy}
              aria-pressed={scope === id}
              className={cn(
                segmentedItemClass,
                "@max-[23rem]/task-pane:px-1",
                scope === id ? "bg-accent text-foreground shadow-xs/5" : undefined,
              )}
              onClick={() => onScope(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          <span className="sr-only">Задач в списке: </span>
          {count}
        </span>
        {searchVisible ? (
          <div className="relative ml-auto w-44 min-w-0 @max-[23rem]/task-pane:order-last @max-[23rem]/task-pane:basis-full">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={inputRef}
              autoFocus
              type="search"
              disabled={busy}
              size="sm"
              maxLength={256}
              aria-label="Поиск по названию или номеру задачи"
              placeholder="Поиск задач"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              onBlur={() => setSearchOpen(false)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                if (query) onQuery("");
                else {
                  setSearchOpen(false);
                  requestAnimationFrame(() => searchButtonRef.current?.focus());
                }
              }}
              className={cn(
                "[&_[data-slot=input]]:h-7 [&_[data-slot=input]]:pl-8 [&_[data-slot=input]]:text-[13px] [&_[data-slot=input]]:leading-7",
                query && "[&_[data-slot=input]]:pr-7",
              )}
            />
            {query && (
              <IconButton
                disabled={busy}
                label="Очистить поиск"
                className="absolute top-0 right-0 size-7"
                onClick={() => {
                  openSearch();
                  onQuery("");
                }}
              >
                <X aria-hidden="true" className="size-3.5" />
              </IconButton>
            )}
          </div>
        ) : (
          <IconButton
            ref={searchButtonRef}
            disabled={busy}
            label="Поиск задач"
            className="ml-auto size-7"
            aria-expanded={false}
            onClick={openSearch}
          >
            <Search aria-hidden="true" className="size-4" />
          </IconButton>
        )}
        <IconButton
          disabled={busy}
          label="Мои задачи"
          className={cn(
            "size-7",
            searchVisible && "@max-[23rem]/task-pane:ml-auto",
            mine && "bg-accent text-foreground",
          )}
          aria-pressed={mine}
          onClick={onMine}
        >
          <UserRound aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
    </header>
  );
}
