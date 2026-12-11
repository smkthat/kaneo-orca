import { useId, type ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ProjectRef } from "../../../plugin/src/protocol";

export type Choice = { id: string; label: string };
type Group = Choice & { items: Choice[] };

export function projectGroups(projects: ProjectRef[]): Group[] {
  const groups = new Map<string, Group>();
  for (const project of projects) {
    const id = project.workspaceId || project.workspaceName || "unassigned";
    const group = groups.get(id) ?? {
      id,
      label: project.workspaceName || "Без рабочего пространства",
      items: [],
    };
    group.items.push({ id: project.id, label: project.name });
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function Picker({
  label,
  value,
  onChange,
  options = [],
  groups,
  placeholder = "Выберите…",
  disabled,
  compact,
  size = compact ? "sm" : "default",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options?: Choice[];
  groups?: Group[];
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  size?: "default" | "sm";
}) {
  const id = useId();
  const items = (groups ? groups.flatMap((group) => group.items) : options).map((option) => ({
    value: option.id,
    label: option.label,
  }));
  const renderItem = (option: Choice) => (
    <SelectItem
      key={option.id}
      value={option.id}
      className={size === "sm" ? "min-h-7 text-xs sm:min-h-7 sm:text-xs" : undefined}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
    </SelectItem>
  );
  return (
    <div className="grid min-w-0 gap-1.5">
      {!compact && <Label htmlFor={id}>{label}</Label>}
      <Select
        items={items}
        value={items.some((item) => item.value === value) ? value : null}
        disabled={disabled || !items.length}
        onValueChange={(next) => onChange(next ?? "")}
      >
        <SelectTrigger
          id={id}
          aria-label={label}
          className={cn(
            "w-full min-w-0",
            size === "sm" && "min-h-7 text-[13px] sm:min-h-7 sm:text-[13px]",
          )}
          size={size}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false} className="max-w-[calc(100vw-16px)] min-w-0">
          {groups
            ? groups.map((group) => (
                <SelectGroup key={group.id}>
                  <SelectGroupLabel>
                    <span className="block whitespace-normal [overflow-wrap:anywhere]">
                      {group.label}
                    </span>
                  </SelectGroupLabel>
                  {group.items.map(renderItem)}
                </SelectGroup>
              ))
            : options.map(renderItem)}
        </SelectPopup>
      </Select>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

export function IconButton({ label, children, ...props }: ButtonProps & { label: string }) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      title={label}
      aria-label={label}
      {...props}
    >
      {children}
    </Button>
  );
}

export function Status({ children, retry }: { children?: ReactNode; retry?: () => void }) {
  return (
    <div
      role="status"
      className="grid min-w-0 grid-cols-1 justify-items-start gap-2 text-sm text-muted-foreground [overflow-wrap:anywhere]"
    >
      {children}
      {retry && (
        <Button variant="outline" size="sm" onClick={retry}>
          Повторить
        </Button>
      )}
    </div>
  );
}
