import { useRef } from "react";
import { AssigneeAvatar } from "@/components/task/properties/assignee-avatar";
import { ClassicPriorityIcon } from "@/components/task-chips/classic-priority-icon";
import { getColumnIcon } from "@/lib/column";
import { resolveLabelColor } from "@/lib/label-color";
import type { TaskColumn, TaskRow } from "../../../../plugin/src/protocol";
import { useTaskAvatar } from "../../integration/orca/task-avatar";

const priorityNames = new Map([
  ["urgent", "Срочно"],
  ["high", "Высокий"],
  ["medium", "Средний"],
  ["low", "Низкий"],
  ["no-priority", "Без приоритета"],
]);

export function priorityName(priority: string) {
  return (priorityNames.get(priority) ?? priority) || "Без приоритета";
}

export function TaskAssignee({
  task,
  className,
}: {
  task: Pick<TaskRow, "assignee" | "assigned" | "assigneeImage">;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const assigned = task.assigned ?? Boolean(task.assignee);
  const image = useTaskAvatar(assigned ? task.assigneeImage : undefined, ref);
  return (
    <span ref={ref} className="inline-flex shrink-0">
      <AssigneeAvatar
        assigned={assigned}
        name={task.assignee}
        image={image}
        className={className}
      />
    </span>
  );
}

export function PriorityGlyph({ priority }: { priority: string }) {
  const knownPriority = priorityNames.has(priority) ? priority : "no-priority";
  return <ClassicPriorityIcon priority={knownPriority} />;
}

export function TaskLabel({ label }: { label: { name: string; color: string } }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: resolveLabelColor(label.color) }}
      />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

export function columnIcon(column: TaskColumn) {
  return getColumnIcon(column.id, column.isFinal, column.icon);
}
