import { PriorityMarks } from "@/components/task-chips/priority-marks";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Circle, CircleDot, ListFilter, RefreshCw } from "lucide-react";
import type { ProjectRef, TaskRow } from "../../../../plugin/src/protocol";
import { IconButton, Picker, projectGroups, Status } from "../../app/controls";

const priorityNames = new Map([
  ["urgent", "Срочно"],
  ["high", "Высокий"],
  ["medium", "Средний"],
  ["low", "Низкий"],
  ["no-priority", "Без приоритета"],
]);

export function StatusIcon({ status }: { status: string }) {
  const value = status.toLowerCase();
  if (["done", "completed", "closed"].includes(value))
    return <CheckCircle2 aria-hidden className="size-4 text-success-foreground" />;
  if (["in-progress", "in_progress", "in progress", "doing"].includes(value))
    return <CircleDot aria-hidden className="size-4 text-warning-foreground" />;
  return <Circle aria-hidden className="size-4 text-muted-foreground" />;
}

export function PriorityBadge({ priority }: { priority: string }) {
  return (
    <Badge variant={priority === "urgent" ? "error" : "outline"}>
      <PriorityMarks priority={priority} />
      {(priorityNames.get(priority) ?? priority) || "Без приоритета"}
    </Badge>
  );
}

export function TaskList({
  projects,
  projectId,
  onProject,
  onRefresh,
  busy,
  query,
  onQuery,
  mine,
  onMine,
  rows,
  selected,
  onSelect,
  message,
  retry,
}: {
  projects: ProjectRef[];
  projectId: string;
  onProject: (id: string) => void;
  onRefresh: () => void;
  busy: boolean;
  query: string;
  onQuery: (value: string) => void;
  mine: boolean;
  onMine: () => void;
  rows: TaskRow[];
  selected: string;
  onSelect: (id: string) => void;
  message: string;
  retry?: () => void;
}) {
  const groups = new Map<string, TaskRow[]>();
  for (const task of rows) {
    const status = task.status || task.statusName;
    const group = groups.get(status) ?? [];
    group.push(task);
    groups.set(status, group);
  }

  return (
    <aside aria-label="Список задач" className="min-w-0 overflow-y-auto border-r">
      <div className="sticky top-0 z-10 grid gap-2 border-b bg-background p-2.5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
          <Picker
            compact
            label="Проект"
            groups={projectGroups(projects)}
            value={projectId}
            onChange={onProject}
            disabled={busy}
            placeholder="Выберите проект"
          />
          <IconButton label="Обновить список" disabled={busy} onClick={onRefresh}>
            <RefreshCw />
          </IconButton>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
          <Input
            type="search"
            aria-label="Поиск задач"
            placeholder="Название или номер"
            size="sm"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
          <Button
            size="sm"
            variant={mine ? "secondary" : "ghost"}
            aria-pressed={mine}
            onClick={onMine}
          >
            <ListFilter />
            Мои
          </Button>
        </div>
      </div>
      {message && (
        <div className="p-3">
          <Status retry={retry}>{message}</Status>
        </div>
      )}
      {[...groups].map(([status, items]) => (
        <section key={status} className="pb-2">
          <h2 className="flex items-center gap-2 bg-muted/50 px-3 py-2 text-sm font-medium">
            <StatusIcon status={status} />
            <span className="min-w-0 truncate">
              {items[0].statusName || status || "Без статуса"}
            </span>
            <span className="text-xs text-muted-foreground">{items.length}</span>
          </h2>
          <ul className="divide-y border-b">
            {items.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  aria-current={task.id === selected}
                  onClick={() => onSelect(task.id)}
                  className="grid w-full cursor-pointer gap-1.5 border-l-2 border-transparent px-3 py-2.5 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=true]:border-primary aria-[current=true]:bg-accent"
                >
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {task.key}
                    </span>
                    {task.assignee && (
                      <span
                        className="max-w-1/2 truncate text-xs text-muted-foreground"
                        title={task.assignee}
                      >
                        {task.assignee}
                      </span>
                    )}
                  </span>
                  <span className="break-words text-sm font-medium">{task.title}</span>
                  <span className="flex flex-wrap gap-1">
                    <PriorityBadge priority={task.priority} />
                    {task.labels.map((label) => (
                      <Badge key={label} variant="secondary">
                        {label}
                      </Badge>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}
