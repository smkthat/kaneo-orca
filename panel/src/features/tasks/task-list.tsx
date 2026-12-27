import { buildSubtaskChildren, flattenSubtaskRows } from "@/lib/subtask-tree";
import { ChevronRight } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { TaskColumn, TaskRelation, TaskRow } from "../../../../plugin/src/protocol";
import { Status } from "../../app/controls";
import { columnIcon } from "./task-properties";
import { ListTaskRow } from "./task-row";
import "./task-list.css";

export function TaskList({
  rows,
  allRows,
  groups,
  relations,
  selected,
  onSelect,
  message,
  retry,
  filtered,
  flat,
}: {
  rows: TaskRow[];
  allRows: TaskRow[];
  groups: TaskColumn[];
  relations: TaskRelation[];
  selected: string;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
  message: string;
  retry?: () => void;
  filtered: boolean;
  flat: boolean;
}) {
  const listId = useId();
  const [collapsedColumns, setCollapsedColumns] = useState<Set<string>>(new Set());
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());
  const children = useMemo(() => buildSubtaskChildren(filtered || flat ? [] : relations), [relations, filtered, flat]);
  const completedColumns = useMemo(
    () => new Set(groups.filter(({ isFinal }) => isFinal).map(({ id }) => id)),
    [groups],
  );
  const tasksById = useMemo(() => new Map(allRows.map((task) => [task.id, task])), [allRows]);
  const rowsByColumn = useMemo(() => {
    const result = new Map<string, TaskRow[]>();
    for (const task of rows) {
      const existing = result.get(task.status);
      if (existing) existing.push(task);
      else result.set(task.status, [task]);
    }
    return result;
  }, [rows]);

  function toggleGroup(id: string) {
    setCollapsedColumns((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleTask(id: string) {
    setExpandedTasks((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const sections = flat && rows.length
    ? [{ id: "sorted", name: "Задачи", icon: null, isFinal: false, position: 0 }]
    : groups;
  return (
    <aside
      aria-label="Список задач"
      className="kaneo-task-list panel-scroll min-w-0 flex-1 bg-muted/20"
    >
      {message && (
        <div className="p-3">
          <Status retry={retry}>{message}</Status>
        </div>
      )}
      {sections.map((column, index) => {
        const tasks = flat ? rows : rowsByColumn.get(column.id) ?? [];
        if (filtered && !tasks.length) return null;

        const expanded = !collapsedColumns.has(column.id);
        const id = `${listId}-${index}`;
        const taskRows = expanded
          ? flattenSubtaskRows({
              tasks,
              children,
              tasksById,
              isExpanded: (rowId) => expandedTasks.has(rowId),
            })
          : [];
        const reserveToggleSpace = taskRows.some((row) => row.childCount > 0);

        return (
          <section aria-labelledby={`${id}-heading`} key={column.id}>
            <h2 id={`${id}-heading`}>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={id}
                onClick={() => toggleGroup(column.id)}
                className="flex h-9 w-full cursor-pointer items-center gap-2 border-b border-border/50 bg-muted/60 px-4 text-left text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={`size-3 shrink-0 text-muted-foreground motion-safe:transition-transform ${expanded ? "rotate-90" : ""}`}
                />
                <span aria-hidden="true" className="shrink-0">
                  {columnIcon(column)}
                </span>
                <span className="truncate">{column.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {tasks.length}
                </span>
              </button>
            </h2>
            <div id={id} hidden={!expanded} className="bg-card">
              {expanded &&
                (taskRows.length ? (
                  <ul>
                    {taskRows.map((row) => (
                      <ListTaskRow
                        key={row.rowId}
                        row={row}
                        selected={row.task.id === selected}
                        isCompleted={completedColumns.has(row.task.status)}
                        onSelect={onSelect}
                        onToggle={toggleTask}
                        reserveToggleSpace={reserveToggleSpace}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="border-b border-border/50 px-4 py-6 text-center text-xs text-muted-foreground">
                    Нет задач
                  </p>
                ))}
            </div>
          </section>
        );
      })}
    </aside>
  );
}
