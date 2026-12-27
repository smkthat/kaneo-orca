import {
  BookmarkPlus, Check, Clock3, GitBranch, ListFilter, Pencil, Settings2, Star, Trash2, X,
} from "lucide-react";
import { useLayoutEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type {
  SavedView, TaskColumn, TaskRow, ViewAction, WorkflowQuery,
} from "../../../../plugin/src/protocol";
import { Field, IconButton, Picker, type Choice } from "../../app/controls";
import { priorities } from "./task-filters";
import { priorityName } from "./task-properties";

type Props = {
  rows: TaskRow[];
  columns: TaskColumn[];
  query: WorkflowQuery;
  views: SavedView[];
  activeId: string;
  defaultId: string;
  treeAvailable: boolean;
  disabled: boolean;
  onQuery: (query: WorkflowQuery) => void;
  onView: (id: string) => void;
  onManage: (action: ViewAction) => Promise<boolean>;
  onEditing: (editing: boolean) => void;
};

const quickFilters = [
  { id: "pinned", icon: Star, label: "Избранное: закреплённые вручную" },
  { id: "recent", icon: Clock3, label: "Недавние: последние открытые карточки" },
  { id: "activeTree", icon: GitBranch, label: "С этим деревом: подтверждённые связи" },
] as const;

const deadlines = [
  { id: "any", label: "Любой" },
  { id: "overdue", label: "Просрочено" },
  { id: "today", label: "Сегодня" },
  { id: "tomorrow", label: "Завтра" },
  { id: "next7days", label: "Ближайшие 7 дней" },
  { id: "none", label: "Без срока" },
] as const;
const order = [
  { id: "priority", label: "По приоритету" },
  { id: "dueDate", label: "По сроку" },
  { id: "number", label: "По номеру" },
] as const;

const facets = {
  statuses: "Статус",
  assigneeIds: "Исполнитель",
  priorities: "Приоритет",
  labelIds: "Метка",
};
type Facet = keyof typeof facets;
const keys = Object.keys(facets) as Facet[];

function choices(names: Map<string, string>): Choice[] {
  const counts = new Map<string, number>();
  for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return Array.from(names, ([id, name]) => ({
    id, label: counts.get(name) === 1 ? name : name + " (" + id + ")",
  }));
}

function directories(rows: TaskRow[], columns: TaskColumn[]) {
  const statuses = new Map(columns.map(({ id, name }) => [id, name]));
  const assignees = new Map([["", "Без исполнителя"]]);
  const labels = new Map<string, string>();
  for (const row of rows) {
    if (!statuses.has(row.status)) statuses.set(row.status, row.statusName || row.status);
    if (row.assigneeId) assignees.set(row.assigneeId, row.assignee || row.assigneeId);
    for (const label of row.labelDetails ?? []) labels.set(label.id, label.name);
  }
  return {
    statuses: choices(statuses),
    assigneeIds: choices(assignees),
    priorities: priorities.map((id) => ({ id, label: priorityName(id) })),
    labelIds: choices(labels),
  };
}

function FacetPicker({ facet, options, selected, disabled, onChange }: {
  facet: Facet;
  options: Choice[];
  selected: string[];
  disabled: boolean;
  onChange: (selected: string[]) => void;
}) {
  const names = new Map(options.map((choice) => [choice.id, choice.label]));
  const available = options.filter(({ id }) => !selected.includes(id));
  const emptyLabel = facet === "labelIds" ? "Любая" : "Любой";
  return (
    <div className="grid min-w-0 content-start gap-1">
      <Picker
        label={facets[facet]}
        size="sm"
        disabled={disabled}
        placeholder={!available.length ? "Нет вариантов" : selected.length ? "Добавить…" : emptyLabel}
        value=""
        options={available.map(({ id, label }) => ({ id: ":" + id, label }))}
        onChange={(value) => {
          // The empty assignee ID is a valid choice, distinct from an empty picker.
          if (value) onChange([...selected, value.slice(1)]);
        }}
      />
      {selected.map((id) => {
        const name = names.get(id) ?? "Недоступно · " + id;
        return (
          <Button
            key={id}
            size="xs"
            variant="secondary"
            disabled={disabled}
            title={name}
            aria-label={"Убрать " + name}
            className={cn("min-w-0 max-w-full justify-between text-xs", !names.has(id) && "text-destructive-foreground")}
            onClick={() => onChange(selected.filter((item) => item !== id))}
          >
            <span className="truncate">{name}</span>
            <X aria-hidden="true" className="size-3" />
          </Button>
        );
      })}
    </div>
  );
}

function Filters({ query, options, disabled, onQuery, onView }: Pick<Props,
  "query" | "disabled" | "onQuery" | "onView"
> & { options: ReturnType<typeof directories> }) {
  const recent = query.quick === "recent";
  return (
    <div className="grid min-w-0 gap-2 pb-1 @min-[18rem]/task-pane:grid-cols-2 @min-[33rem]/task-pane:grid-cols-3">
      {keys.map((key) => (
        <FacetPicker
          key={key}
          facet={key}
          selected={query[key]}
          options={options[key]}
          disabled={disabled}
          onChange={(items) => onQuery({ ...query, [key]: items })}
        />
      ))}
      <Picker
        label="Срок"
        size="sm"
        options={[...deadlines]}
        value={query.due}
        disabled={disabled}
        onChange={(value) => {
          const due = deadlines.find((item) => item.id === value);
          if (due) onQuery({ ...query, due: due.id });
        }}
      />
      <Picker
        label="Порядок задач"
        size="sm"
        options={recent ? [{ id: "recent", label: "По открытию" }] : [...order]}
        value={recent ? "recent" : query.sort}
        disabled={disabled || recent}
        onChange={(value) => {
          const sort = order.find((item) => item.id === value);
          if (sort) onQuery({ ...query, sort: sort.id });
        }}
      />
      <Button
        className="col-span-full justify-self-start text-xs"
        size="xs"
        variant="ghost"
        disabled={disabled}
        onClick={() => onView("")}
      >
        Сбросить всё
      </Button>
    </div>
  );
}

type Editor = { kind: "create" } | { kind: "rename" | "delete"; view: SavedView };

function ViewEditor({ editor, query, disabled, pending, views, cancel, submit }: {
  editor: Editor;
  query: WorkflowQuery;
  disabled: boolean;
  pending: boolean;
  views: SavedView[];
  cancel: () => void;
  submit: (action: ViewAction) => void;
}) {
  const [name, setName] = useState(editor.kind === "rename" ? editor.view.name : "");
  const deleting = editor.kind === "delete";
  const stale = editor.kind !== "create" &&
    !views.some(({ id, name }) => id === editor.view.id && name === editor.view.name);
  return (
    <form
      className="grid min-w-0 gap-2 pb-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || pending || stale) return;
        if (editor.kind === "delete") submit({ kind: "delete", id: editor.view.id });
        else if (name.trim()) submit(editor.kind === "create"
          ? { kind: "create", name: name.trim(), query }
          : { kind: "rename", id: editor.view.id, name: name.trim() });
      }}
    >
      {deleting ? (
        <p className="[overflow-wrap:anywhere]">Удалить выборку «{editor.view.name}»?</p>
      ) : (
        <Field label="Название выборки">
          {(id) => (
            <Input
              id={id}
              size="sm"
              autoFocus
              value={name}
              disabled={disabled || pending}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
      )}
      {stale && !pending && <p role="status">Выборка изменилась или удалена. Откройте её заново.</p>}
      <div className="flex flex-wrap gap-1">
        <Button
          type="submit"
          variant={deleting ? "destructive" : "default"}
          size="xs"
          disabled={disabled || pending || stale || (!deleting && !name.trim())}
        >
          {deleting ? "Удалить" : "Сохранить"}
        </Button>
        <Button size="xs" variant="ghost" autoFocus={deleting} disabled={pending} onClick={cancel}>
          Отмена
        </Button>
      </div>
    </form>
  );
}

function ViewManager({ views, defaultId, disabled, onEdit, onDefault }: Pick<Props,
  "views" | "defaultId" | "disabled"
> & { onEdit: (editor: Editor) => void; onDefault: (id: string) => void }) {
  return (
    <div className="min-w-0 divide-y divide-border/60">
      {views.map((view) => {
        const preferred = view.id === defaultId;
        return (
          <div className="flex min-w-0 items-center gap-1 py-0.5" key={view.id}>
            <span className="mr-auto min-w-0 [overflow-wrap:anywhere]">{view.name}</span>
            <IconButton
              className={cn("size-7", preferred && "bg-accent")}
              label={(preferred ? "Снять по умолчанию " : "По умолчанию ") + view.name}
              aria-pressed={preferred}
              disabled={disabled}
              onClick={() => onDefault(preferred ? "" : view.id)}
            >
              <Check aria-hidden="true" className="size-4" />
            </IconButton>
            <IconButton
              className="size-7"
              label={"Переименовать " + view.name}
              disabled={disabled}
              onClick={() => onEdit({ kind: "rename", view })}
            >
              <Pencil aria-hidden="true" className="size-3.5" />
            </IconButton>
            <IconButton
              className="size-7"
              label={"Удалить " + view.name}
              disabled={disabled}
              onClick={() => onEdit({ kind: "delete", view })}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
            </IconButton>
          </div>
        );
      })}
      {!views.length && <p className="text-muted-foreground">Нет сохранённых выборок</p>}
    </div>
  );
}

export function TaskFilterControls({
  rows, columns, query, views, activeId, defaultId, treeAvailable,
  disabled, onQuery, onView, onManage, onEditing,
}: Props) {
  const [panel, setPanel] = useState<"filters" | "manage" | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pending, setPending] = useState(false);
  const editing = !!editor || pending;
  const locked = disabled || editing;
  const options = useMemo(() => directories(rows, columns), [rows, columns]);
  const missing = keys.filter((key) => {
    const available = new Set(options[key].map(({ id }) => id));
    return query[key].some((id) => !available.has(id));
  });
  const count = keys.reduce((n, key) => n + query[key].length, Number(query.due !== "any"));
  const context = {
    all: "Все задачи · без быстрого фильтра",
    pinned: "Избранное · ручное закрепление",
    recent: "Недавние · история открытий",
    activeTree: treeAvailable ? "С этим деревом · подтверждённые связи" : "Активное дерево не определено",
  }[query.quick];

  useLayoutEffect(() => {
    onEditing(editing);
    return () => onEditing(false);
  }, [editing, onEditing]);

  async function manage(action: ViewAction) {
    if (pending || disabled) return;
    setPending(true);
    try {
      if (await onManage(action)) {
        setEditor(null);
        if (action.kind === "create") setPanel(null);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-label="Фильтры и выборки"
      className="panel-scroll max-h-[42%] shrink-0 space-y-1.5 border-b border-border/80 px-2 py-1.5 text-xs"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || pending || (!editor && !panel)) return;
        event.stopPropagation();
        if (editor) setEditor(null);
        else setPanel(null);
      }}
    >
      <div className="flex flex-wrap items-center gap-1">
        <div
          role="group"
          aria-label="Быстрые фильтры"
          className="mr-auto flex items-center rounded-lg border border-border/80 p-0.5"
        >
          {quickFilters.map(({ id, label, icon: Icon }) => {
            const active = query.quick === id;
            const unavailable = id === "activeTree" && !treeAvailable;
            return (
              <IconButton
                key={id}
                label={label}
                title={unavailable ? "Активное дерево не определено" : label}
                aria-pressed={active}
                className={cn("size-7 rounded-md text-muted-foreground", active && "bg-accent text-foreground")}
                disabled={locked || unavailable}
                onClick={() => onQuery({ ...query, quick: active ? "all" : id })}
              >
                <Icon aria-hidden="true" className="size-4" />
              </IconButton>
            );
          })}
          <IconButton
            label="Сбросить быстрые фильтры"
            title="Все задачи: сбросить только эту группу"
            className="size-7 text-muted-foreground"
            disabled={locked || query.quick === "all"}
            onClick={() => onQuery({ ...query, quick: "all" })}
          >
            <X aria-hidden="true" className="size-3.5" />
          </IconButton>
        </div>
        <Button
          aria-label="Фильтры"
          aria-expanded={panel === "filters" && !editor}
          variant={panel === "filters" || count || query.sort !== "priority" ? "secondary" : "ghost"}
          size="xs"
          className="h-7 text-xs sm:h-7"
          disabled={locked}
          onClick={() => setPanel(panel === "filters" ? null : "filters")}
        >
          <ListFilter aria-hidden="true" className="size-4" />
          <span className="@max-[18rem]/task-pane:hidden">Фильтры</span>
          {!!count && <span className="tabular-nums">{count}</span>}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          className="h-7 px-1.5 text-xs sm:h-7"
          aria-label="Сохранить выборку"
          title="Сохранить выборку"
          disabled={locked}
          onClick={() => setEditor({ kind: "create" })}
        >
          <BookmarkPlus aria-hidden="true" className="size-4" />
          <span className="@max-[26rem]/task-pane:hidden">Сохранить выборку</span>
        </Button>
        <IconButton
          label="Управление выборками"
          className={cn("size-7", panel === "manage" && "bg-accent")}
          aria-expanded={panel === "manage" && !editor}
          disabled={locked}
          onClick={() => setPanel(panel === "manage" ? null : "manage")}
        >
          <Settings2 aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
      <p className="text-muted-foreground" aria-live="polite">{context}</p>
      {!!missing.length && (
        <p role="status" className="[overflow-wrap:anywhere]">
          Недоступные значения в фильтрах: {missing.map((key) => facets[key]).join(", ")}.
        </p>
      )}
      {(query.labelIds.length > 0 || panel === "filters") && rows.some((row) => row.labelsUnavailable) && (
        <p role="status">Для части задач доступны не все метки.</p>
      )}
      {editor ? (
        <ViewEditor
          editor={editor}
          query={query}
          views={views}
          disabled={disabled}
          pending={pending}
          cancel={() => setEditor(null)}
          submit={manage}
        />
      ) : panel === "manage" ? (
        <ViewManager
          views={views}
          defaultId={defaultId}
          disabled={locked}
          onEdit={setEditor}
          onDefault={(id) => void manage({ kind: "default", id })}
        />
      ) : (
        <>
          {!!views.length && (
            <div className="flex flex-wrap gap-1" role="group" aria-label="Выборки">
              {views.map((view) => {
                const active = view.id === activeId;
                return (
                  <Button
                    key={view.id}
                    size="xs"
                    variant={active ? "secondary" : "outline"}
                    className={cn("min-w-0 max-w-full text-xs", active && "border-foreground/30")}
                    aria-label={view.name}
                    title={active ? "Сбросить выборку «" + view.name + "»" : view.name}
                    aria-pressed={active}
                    disabled={locked}
                    onClick={() => onView(view.id)}
                  >
                    {view.id === defaultId && <Check className="size-3" aria-label="По умолчанию" />}
                    <span className="truncate">{view.name}</span>
                    {active && <X aria-hidden="true" className="size-3" />}
                  </Button>
                );
              })}
            </div>
          )}
          {panel === "filters" && (
            <Filters query={query} options={options} disabled={locked} onQuery={onQuery} onView={onView} />
          )}
        </>
      )}
    </section>
  );
}
