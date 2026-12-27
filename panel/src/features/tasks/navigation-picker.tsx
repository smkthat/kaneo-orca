import { GitBranch, Search, Star } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { NavigationEntry, TaskRow, TaskSelection } from "../../../../plugin/src/protocol";
import { IconButton, Status } from "../../app/controls";
import { chooseTask, currentChoice, navigationOptions, type PendingLink } from "./navigation-options";

type Props = {
  mode: "list" | "search";
  entries: NavigationEntry[];
  rows: TaskRow[];
  projectId: string;
  branch: string;
  recent: string[];
  pinned: string[];
  busy: boolean;
  onOpen: (task: TaskSelection) => void;
  onPrimary: (task: TaskSelection) => void;
  onLink: (task: TaskSelection) => void;
};

const sources = {
  branch: "По ветке",
  recent: "Недавние",
  pinned: "Избранное",
  other: "",
};

const rowClass = "h-auto min-w-0 flex-1 shrink justify-start gap-2 whitespace-normal px-2 py-2 text-left text-sm sm:h-auto";
const keyClass = "text-xs font-medium tabular-nums text-muted-foreground [overflow-wrap:anywhere]";

/** Keep the saved link usable even when the worker has only an opaque task ID. */
function SavedLinks({ entries, busy, onOpen, onPrimary }: Props) {
  const hint = useId();
  if (!entries.length) return <Status>Сохранённых связей нет.</Status>;
  const primary = entries.find((entry) => entry.primary);
  const additional = entries.length - 1;
  const projects = new Set(entries.map((entry) => entry.projectId));
  return (
    <>
      <p className="px-2 py-1 text-xs text-muted-foreground">
        {!primary ? "Основная задача не выбрана. " : additional > 0 &&
          <><strong className="text-foreground">+{additional}</strong> — число сохранённых связей помимо основной. </>}
        Доступность задач проверяется при открытии.
      </p>
      <ul className="divide-y divide-border/60">
        {entries.map((entry, index) => {
          const key = entry.key || entry.taskId;
          const task = { projectId: entry.projectId, taskId: entry.taskId };
          const description = hint + "-" + index;
          return (
            <li
              key={JSON.stringify([task.projectId, task.taskId])}
              className="flex min-w-0 items-center gap-1 py-0.5"
            >
              <Button
                variant="ghost"
                className={rowClass}
                aria-label={"Открыть " + key}
                aria-describedby={description}
                disabled={busy}
                onClick={() => onOpen(task)}
              >
                <span className="grid min-w-0 gap-0.5">
                  <span className={keyClass}>{key}</span>
                  <span id={description} className="[overflow-wrap:anywhere]">
                    {entry.title.trim() || "Название недоступно"}
                    {projects.size > 1 && (
                      <span className="block text-xs text-muted-foreground">Проект {task.projectId}</span>
                    )}
                  </span>
                </span>
              </Button>
              {entry.primary ? (
                <span className="mr-2 inline-flex items-center gap-1 text-xs font-medium">
                  <Star aria-hidden="true" className="size-3.5 fill-current" />
                  Основная
                </span>
              ) : (
                <IconButton
                  label={"Сделать основной " + key}
                  aria-describedby={description}
                  disabled={busy}
                  className="mr-1 size-7 text-muted-foreground"
                  onClick={() => onPrimary(task)}
                >
                  <Star aria-hidden="true" className="size-4" />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Search the supplied project board. Only a separate confirmation can request a link. */
function TaskSearch({ rows, projectId, branch, recent, pinned, busy, onLink }: Props) {
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<PendingLink | null>(null);
  const [stale, setStale] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const target = choice && currentChoice(choice, rows, projectId, branch);

  // Once invalidated, an old confirmation must not revive if the row returns.
  if (choice && !target) {
    setChoice(null);
    setStale(true);
  }

  useLayoutEffect(() => {
    if (choice || !trigger.current) return;
    const button = trigger.current;
    trigger.current = null;
    if (button.isConnected && !button.disabled) button.focus();
    else input.current?.focus();
  }, [choice]);

  function confirm() {
    if (busy || !choice) return;
    const row = currentChoice(choice, rows, projectId, branch);
    if (!row) {
      setStale(true);
      setChoice(null);
      return;
    }
    trigger.current = null;
    setChoice(null);
    onLink({ projectId, taskId: row.id });
  }

  const options = navigationOptions(rows, { text, branch, recent, pinned });
  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !choice) return;
        event.preventDefault();
        event.stopPropagation();
        setChoice(null);
      }}
    >
      {target && (
        <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-card p-3 text-sm [overflow-wrap:anywhere]">
          <div className="grid gap-1">
            <p className="font-medium">Привязать задачу к активному дереву?</p>
            {branch && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
                {branch}
              </p>
            )}
          </div>
          <div>
            <p className={keyClass}>{target.key || target.id}</p>
            <p>{target.title.trim() || "Название недоступно"}</p>
          </div>
          <p className="text-xs text-muted-foreground">Связь сохранится локально. Задача в Kaneo не изменится.</p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" variant="outline" autoFocus onClick={() => setChoice(null)}>Отмена</Button>
            <Button size="xs" disabled={busy} onClick={confirm}>Подтвердить привязку</Button>
          </div>
        </div>
      )}
      <div
        hidden={!!target}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, button:enabled"));
          const index = controls.findIndex((element) => element === event.target);
          const next = controls[index + (event.key === "ArrowDown" ? 1 : -1)];
          if (index < 0 || !next) return;
          event.preventDefault();
          event.stopPropagation();
          next.focus();
        }}
      >
        <div className="sticky top-0 z-10 grid gap-2 bg-background px-1 py-2">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={input}
              type="search"
              size="sm"
              autoFocus
              aria-label="Поиск по ключу или названию"
              placeholder="Поиск по ключу или названию"
              className="[&_[data-slot=input]]:pl-8 [&_[data-slot=input]]:text-sm"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          {stale && <Status>Данные задачи изменились. Выберите задачу заново.</Status>}
        </div>
        {!options.length && !busy && (
          <div className="p-2">
            <Status>{rows.length ? "Задачи не найдены." : "В проекте нет задач."}</Status>
          </div>
        )}
        <ul className="divide-y divide-border/60">
          {options.map(({ row, source }, index) => {
            const description = hint + "-" + index;
            return (
              <li key={row.id} className="flex min-w-0 py-0.5">
                <Button
                  variant="ghost"
                  className={rowClass}
                  aria-label={"Выбрать " + (row.key || row.id)}
                  aria-describedby={description}
                  disabled={busy || !projectId}
                  onClick={(event) => {
                    trigger.current = event.currentTarget;
                    setStale(false);
                    setChoice(chooseTask(row, projectId, branch));
                  }}
                >
                  <span className="grid min-w-0 flex-1 gap-0.5" id={description}>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={keyClass}>{row.key || row.id}</span>
                      {sources[source] && (
                        <span className="rounded-md bg-accent px-1.5 py-0.5 text-xs text-accent-foreground">
                          {sources[source]}
                        </span>
                      )}
                      <span className="ml-auto text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {row.statusName}
                      </span>
                    </span>
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">
                      {row.title.trim() || "Название недоступно"}
                    </span>
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** The parent owns navigation identity, loading, focus verification and all RPCs. */
export function NavigationPicker(props: Props) {
  return (
    <div className="panel-scroll min-w-0 flex-1 scroll-pt-14">
      <div className="mx-auto w-full max-w-3xl px-2 pb-3">
        {props.mode === "list"
          ? <SavedLinks {...props} />
          : <TaskSearch key={JSON.stringify([props.projectId, props.branch])} {...props} />}
      </div>
    </div>
  );
}
