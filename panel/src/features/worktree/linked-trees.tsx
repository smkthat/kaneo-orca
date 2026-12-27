import { SectionHeader } from "@/components/task/sections/section-header";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { GitBranch, Link2, Star, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LinkedWork, TreeChoice, TreeLayout, TreeLink } from "../../../../plugin/src/protocol";
import { IconButton, Picker, Status } from "../../app/controls";
import { describeError, request } from "../../integration/orca/bridge";

const labels = {
  available: "Доступно",
  missing: "Нет в списке Orca",
  unknown: "Статус неизвестен",
};

type Selection = { projectId: string; taskId: string };
type Editor = { kind: "link" } | { kind: "unlink"; edge: TreeLink };
type EditorProps = { busy: boolean; cancel: () => void };
const smallButton = "h-7 px-2 text-xs sm:h-7 sm:text-xs";

/** Collect one revision before exposing actions, including fragmented replacement lists. */
async function collectLinks(task: Selection, first: LinkedWork, signal?: AbortSignal): Promise<LinkedWork> {
  const edges = new Map<string, TreeLink>();
  let page = first;
  for (;;) {
    for (const edge of page.trees) {
      const current = edges.get(edge.id);
      if (current) current.replacements.push(...edge.replacements);
      else edges.set(edge.id, { ...edge, replacements: [...edge.replacements] });
    }
    if (!page.cursor) return { ...first, cursor: undefined, trees: [...edges.values()] };
    page = await request("linkedWork", { ...task, cursor: page.cursor }, { signal });
    if (page.revision !== first.revision) throw new Error("Связи изменились. Обновите список.");
  }
}

/** A remote host can have the same branch name as a local worktree. */
function treeLocation(edge: TreeLink) {
  const host = edge.tree?.hostId;
  const location = edge.environment === "local" ? "Эта Orca" : edge.environment;
  return [
    location,
    host && host !== "local" && host,
    edge.tree?.projectId,
    (edge.tree?.id || edge.id).slice(0, 8),
  ].filter(Boolean).join(" · ");
}

/** A suggested branch is a hint only. The picker submits the exact selected reference. */
function TreePicker({ projectId, taskId, busy, cancel, link }: Selection & EditorProps & {
  link: (choice: TreeChoice) => void;
}) {
  const [choices, setChoices] = useState<TreeChoice[]>();
  const [warning, setWarning] = useState("");
  const [value, setValue] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request("treeChoices", { projectId, taskId }, { signal })
      .then((result) => {
        if (signal.aborted) return;
        setChoices(result.choices);
        setWarning(result.warning ?? "");
      })
      .catch((cause) => {
        if (!signal.aborted) setWarning(describeError(cause, "Не удалось получить рабочие деревья."));
      });
    return () => controller.abort();
  }, [projectId, taskId, attempt]);

  const selected = value ? choices?.[Number(value)] : undefined;
  return (
    <>
      <Picker
        label="Рабочее дерево"
        size="sm"
        placeholder={choices || warning ? "Выберите дерево" : "Загружаем деревья…"}
        disabled={busy}
        options={choices?.map(({ label, branch, suggested }, index) => ({
          id: String(index),
          label: [label, branch !== label && branch, suggested && "Номер задачи в ветке"]
            .filter(Boolean)
            .join(" · "),
        }))}
        value={value}
        onChange={setValue}
      />
      {warning && (
        <Status
          retry={!choices ? () => {
            setWarning("");
            setAttempt((n) => n + 1);
          } : undefined}
        >
          {warning}
        </Status>
      )}
      {!warning && choices?.length === 0 && <Status>Нет доступных деревьев для привязки.</Status>}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="xs"
          className={smallButton}
          disabled={busy || !selected}
          onClick={() => selected && link(selected)}
        >
          Привязать
        </Button>
        <Button size="xs" className={smallButton} variant="outline" disabled={busy} onClick={cancel}>
          Отмена
        </Button>
      </div>
    </>
  );
}

/** Removal and any promotion are one request, including for unavailable trees. */
function UnlinkConfirmation({ edge, busy, cancel, unlink }: EditorProps & {
  edge: TreeLink;
  unlink: (replacement?: Selection) => void;
}) {
  const [value, setValue] = useState("");
  const candidates = edge.primary ? edge.replacements : [];
  const selected = value ? candidates[Number(value)] : undefined;
  return (
    <>
      <p className="text-[13px] [overflow-wrap:anywhere]">
        Отвязать <strong>{edge.branch || "дерево без имени"}</strong> ({treeLocation(edge)}) от этой задачи?
        Удалится только локальная связь. Дерево, ветка, чаты и задача сохранятся.
      </p>
      {candidates.length === 1 && (
        <Status>Основной станет задача {candidates[0].label}.</Status>
      )}
      {candidates.length > 1 && (
        <Picker
          label="Новая основная задача"
          size="sm"
          placeholder="Выберите задачу"
          options={candidates.map(({ label, projectId, taskId }, index) => ({
            id: String(index),
            label: candidates.some((item, i) => i !== index && item.label === label)
              ? [label, projectId, taskId].join(" · ")
              : label,
          }))}
          value={value}
          onChange={setValue}
          disabled={busy}
        />
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="xs"
          variant="destructive-outline"
          className={smallButton}
          disabled={busy || (candidates.length > 1 && !selected)}
          onClick={() => unlink(selected && { projectId: selected.projectId, taskId: selected.taskId })}
        >
          Подтвердить отвязку
        </Button>
        <Button size="xs" className={smallButton} variant="outline" disabled={busy} onClick={cancel}>
          Отмена
        </Button>
      </div>
    </>
  );
}

/** Keep transient choices and pending reads local to the current card. */
type TreeProps = Selection & { creating: boolean; onEditing: (active: boolean) => void };
export function LinkedTrees(props: TreeProps) {
  return <TreePanel key={JSON.stringify([props.projectId, props.taskId])} {...props} />;
}

function TreePanel({ projectId, taskId, creating, onEditing }: TreeProps) {
  const [work, setWork] = useState<LinkedWork>();
  const [layout, setLayout] = useState<TreeLayout>();
  const [expanded, setExpanded] = useState(false);
  const [editor, setEditor] = useState<Editor>();
  const [feedback, setFeedback] = useState("");
  const [readError, setReadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const editingNow = useRef(false);
  useLayoutEffect(() => {
    editingNow.current = !!editor;
    onEditing(!!editor || saving);
    return () => onEditing(false);
  }, [editor, saving, onEditing]);
  const savingNow = useRef(false);
  const invalidated = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const editorBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let pending: AbortController | undefined;
    function refreshLayout() {
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      request("workflowPreferences", undefined, { signal })
        .then((result) => {
          if (!signal.aborted) setLayout(result.treeLayout);
        })
        .catch(() => {
          if (!signal.aborted) setLayout(undefined);
        });
    }
    const subscription = window.orca?.plugin?.on("workflow.changed", refreshLayout);
    return () => {
      pending?.abort();
      subscription?.dispose();
    };
  }, []);

  useEffect(() => {
    if (creating) {
      setEditor(undefined);
      return;
    }
    let pending: AbortController | undefined;
    function read() {
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      setReading(true);
      setReadError("");
      request("linkedWork", { projectId, taskId }, { signal })
        .then((first) => collectLinks({ projectId, taskId }, first, signal))
        .then((result) => {
          if (!signal.aborted) setWork(result);
        })
        .catch(() => {
          if (!signal.aborted) setReadError("Не удалось загрузить рабочие деревья.");
        })
        .finally(() => {
          if (!signal.aborted) setReading(false);
        });
    }
    const subscription = window.orca?.plugin?.on("treeLinks.changed", () => {
      if (savingNow.current || editingNow.current) {
        invalidated.current = true;
        return;
      }
      read();
    });
    read();
    return () => {
      pending?.abort();
      subscription?.dispose();
    };
  }, [projectId, taskId, creating, attempt]);

  function open(next: Editor, button: HTMLButtonElement) {
    trigger.current = button;
    setFeedback("");
    setEditor(next);
    requestAnimationFrame(() => editorBox.current?.focus());
  }

  function refreshIfNeeded() {
    if (!invalidated.current) return;
    invalidated.current = false;
    setReading(true);
    setAttempt((n) => n + 1);
  }

  function close() {
    setEditor(undefined);
    refreshIfNeeded();
    requestAnimationFrame(() => {
      const button = trigger.current;
      (button?.isConnected ? button : addButton.current)?.focus();
    });
  }

  async function save(change: () => Promise<LinkedWork>) {
    if (savingNow.current || creating || reading || readError) return;
    savingNow.current = true;
    setSaving(true);
    setFeedback("");
    try {
      setWork(await collectLinks({ projectId, taskId }, await change()));
    } catch (cause) {
      setFeedback(describeError(cause, "Не удалось изменить связь. Проверьте список."));
      invalidated.current = true;
    } finally {
      savingNow.current = false;
      setSaving(false);
      if (editor) close();
      else refreshIfNeeded();
    }
  }

  const disabled = creating || saving || reading || !!readError;
  const selection = { projectId, taskId, revision: work?.revision ?? "" };
  const checkId = work?.pendingCheckId;
  const trees = work?.trees ?? [];
  const view = layout ?? work?.layout;
  const chips = view === "chips";
  return (
    <section aria-label="Рабочие деревья" className="min-w-0 space-y-1">
      <SectionHeader
        title="Рабочие деревья"
        meta={!!trees.length && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {trees.length}{!work?.complete && "+"}
          </span>
        )}
        action={
          <IconButton
            ref={addButton}
            label="Привязать дерево"
            className="size-7"
            disabled={!work || disabled || !!editor}
            onClick={(event) => open({ kind: "link" }, event.currentTarget)}
          >
            <Link2 aria-hidden className="size-4" />
          </IconButton>
        }
      />
      {readError ? (
        <Status retry={() => setAttempt((n) => n + 1)}>{readError}</Status>
      ) : !work && !creating ? (
        <Status>Загружаем рабочие деревья…</Status>
      ) : null}
      {work && (work.warning || !work.complete) && (
        <Status>{work.warning || "Список связей может быть неполным."}</Status>
      )}
      {checkId && (
        <Button
          size="xs"
          variant="outline"
          className={smallButton}
          disabled={disabled || !!editor}
          onClick={() => save(() => request("confirmTreeCheck", { ...selection, checkId }))}
        >
          Я проверил связь
        </Button>
      )}
      {work?.complete && !trees.length && !readError && !creating && !reading && (
        <p className="px-2 py-1 text-xs text-muted-foreground">Нет связанных деревьев.</p>
      )}
      {feedback && <Status>{feedback}</Status>}
      {editor && (
        <div
          ref={editorBox}
          role="group"
          aria-label={editor.kind === "link" ? "Привязка дерева" : "Отвязка дерева"}
          tabIndex={-1}
          className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border bg-card p-2.5 text-xs"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented && !saving) close();
          }}
        >
          {editor.kind === "link" ? (
            <TreePicker
              projectId={projectId}
              taskId={taskId}
              busy={disabled}
              cancel={close}
              link={({ tree }) => save(() => request("linkExistingTree", { ...selection, tree }))}
            />
          ) : (
            <UnlinkConfirmation
              edge={editor.edge}
              busy={disabled}
              cancel={close}
              unlink={(replacement) => save(() => request("unlinkTaskTree", {
                ...selection, edgeId: editor.edge.id, ...(replacement ? { replacement } : {}),
              }))}
            />
          )}
        </div>
      )}
      {!!trees.length && (
        <ul data-layout={view} className={chips ? "flex flex-wrap gap-1.5" : "divide-y divide-border/60"}>
          {(expanded ? trees : trees.slice(0, 3)).map((edge) => {
            const branch = edge.branch || "Ветка неизвестна";
            const role = edge.unresolved ? "Роль не определена" : edge.primary ? "Основная" : "Дополнительная";
            const place = treeLocation(edge);
            return (
              <li
                key={edge.id}
                className={cn(
                  "flex min-w-0 max-w-full items-center gap-1.5 py-1 text-[13px]",
                  chips ? "rounded-xl border bg-muted/40 pl-2 pr-1" : "px-2",
                )}
              >
                <GitBranch aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <code className="text-xs">{branch}</code>
                  <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <span className="min-w-0">{place} · {labels[edge.status]}</span>
                    <span className={edge.primary ? "font-medium text-foreground" : undefined}>{role}</span>
                  </div>
                </div>
                {edge.tree && !edge.primary && edge.status === "available" && (
                  <IconButton
                    label={"Назначить основной для " + branch + " · " + place}
                    className="size-7"
                    disabled={disabled || !!editor}
                    onClick={() => save(() => request("setPrimaryTask", { ...selection, edgeId: edge.id }))}
                  >
                    <Star aria-hidden className="size-3.5" />
                  </IconButton>
                )}
                <IconButton
                  label={"Отвязать " + branch + " · " + place}
                  className="size-7"
                  disabled={disabled || !!editor}
                  onClick={(event) => open({ kind: "unlink", edge }, event.currentTarget)}
                >
                  <X aria-hidden className="size-3.5" />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
      {trees.length > 3 && (
        <Button size="xs" variant="ghost" className={smallButton} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Свернуть" : "Показать все"}
        </Button>
      )}
    </section>
  );
}
