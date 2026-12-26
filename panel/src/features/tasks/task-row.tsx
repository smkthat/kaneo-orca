import { SubtaskProgressGlyph } from "@/components/task-chips/subtask-progress-glyph";
import { cn } from "@/lib/cn";
import type { SubtaskRow } from "@/lib/subtask-tree";
import { Calendar, ChevronRight } from "lucide-react";
import type { TaskRow } from "../../../../plugin/src/protocol";
import { PriorityGlyph, priorityName, TaskAssignee, TaskLabel } from "./task-properties";

const labelClass =
  "inline-flex h-5.5 min-w-0 items-center rounded-md border border-chip-border px-1.5 text-xs text-chip-foreground";
const labelSorter = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
const dateFormatter = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short" });
const fullDateFormatter = new Intl.DateTimeFormat("ru", { dateStyle: "long" });

export function ListTaskRow({
  row,
  selected,
  isCompleted,
  reserveToggleSpace,
  onSelect,
  onToggle,
}: {
  row: SubtaskRow<TaskRow>;
  selected: boolean;
  isCompleted: boolean;
  reserveToggleSpace: boolean;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
  onToggle: (id: string) => void;
}) {
  const { task, rowId, depth, childCount, isExpanded } = row;
  const labels = (
    task.labelDetails?.length
      ? [...task.labelDetails]
      : task.labels.map((name) => ({ id: name, name, color: "" }))
  ).sort((left, right) => labelSorter.compare(left.name, right.name));
  const due = task.dueDate ? new Date(task.dueDate) : null;
  const dueDate = due && Number.isFinite(due.getTime()) ? due : null;
  const overdue = dueDate && !isCompleted && dueDate < new Date(new Date().setHours(0, 0, 0, 0));
  const progress = task.subtaskCounts;
  const assignee = task.assignee || (task.assigned ? "Исполнитель" : "Без исполнителя");

  return (
    <li
      className={cn(
        "kaneo-task-row flex h-10 items-center border-b border-border/50 bg-card px-3.5 hover:bg-accent/60 motion-safe:transition-colors",
        selected && "bg-accent/60 ring-1 ring-inset ring-ring/30",
      )}
    >
      {depth > 0 && (
        <span
          aria-hidden="true"
          className="shrink-0"
          style={{ width: `calc(var(--task-indent, 0.75rem) * ${Math.min(depth, 3)})` }}
        />
      )}
      {reserveToggleSpace &&
        (childCount > 0 ? (
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? "Свернуть" : "Развернуть"} подзадачи ${task.key}`}
            className="mr-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onToggle(rowId)}
          >
            <ChevronRight
              aria-hidden="true"
              className={cn("size-3 motion-safe:transition-transform", isExpanded && "rotate-90")}
            />
          </button>
        ) : (
          <span aria-hidden="true" className="mr-0.5 w-6 shrink-0" />
        ))}
      <button
        type="button"
        data-task-row={task.id}
        aria-current={selected || undefined}
        onClick={(event) => onSelect(task.id, event.currentTarget)}
        className="kaneo-task-row-button flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span
          className="flex size-5.5 shrink-0 items-center justify-center [&_svg]:size-3.5"
          title={priorityName(task.priority)}
        >
          <PriorityGlyph priority={task.priority} />
          <span className="sr-only">{priorityName(task.priority)}</span>
        </span>
        <span
          className="kaneo-task-row-key w-13 shrink-0 truncate font-mono text-xs text-muted-foreground"
          title={task.key}
        >
          {task.key}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="kaneo-task-summary flex min-w-0 max-w-max flex-1 items-center gap-2">
            <span
              className="kaneo-task-row-title min-w-0 truncate text-sm leading-tight"
              title={task.title}
            >
              {task.title}
            </span>
            {!!progress?.total && (
              <span
                title={`Выполнено ${progress.completed} из ${progress.total} подзадач`}
                className="kaneo-task-progress flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground [&_svg]:size-3"
              >
                <SubtaskProgressGlyph completed={progress.completed} total={progress.total} />
                {progress.completed}/{progress.total}
              </span>
            )}
          </span>
          {labels.length > 0 && (
            <span
              className="kaneo-task-labels ml-auto min-w-0 grid-flow-col items-center gap-1 overflow-hidden"
              title={labels.map(({ name }) => name).join(", ")}
            >
              {labels.slice(0, 2).map((label) => (
                <span className={labelClass} key={label.id}>
                  <TaskLabel label={label} />
                </span>
              ))}
              {labels.length > 2 && (
                <span className={cn(labelClass, "min-w-max")}>+{labels.length - 2}</span>
              )}
            </span>
          )}
        </span>
        {dueDate && (
          <time
            dateTime={task.dueDate ?? undefined}
            title={fullDateFormatter.format(dueDate)}
            className={cn(
              labelClass,
              "kaneo-task-due-date shrink-0 gap-1",
              overdue && "font-medium text-due-overdue",
            )}
          >
            <Calendar aria-hidden="true" className={cn("size-3", !overdue && "text-chip-icon")} />
            {dateFormatter.format(dueDate)}
          </time>
        )}
        <span className="inline-flex shrink-0" title={assignee}>
          <TaskAssignee task={task} className="size-5.5 text-[9px]" />
          <span className="sr-only">{assignee}</span>
        </span>
      </button>
    </li>
  );
}
