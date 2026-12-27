import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type {
  FocusSnapshot,
  ProjectRef,
  WorkflowChange,
  WorkflowPreferences,
} from "../../../../plugin/src/protocol";
import { describeError, request } from "../../integration/orca/bridge";
import { projectMode } from "../settings/project-links";

type Prompt = {
  kind: "proposal" | "confirmed";
  project: ProjectRef;
  revision: string;
  orcaId: string;
  choiceKey: string;
};

function Question({ prompt, answer, saving }: {
  prompt: Prompt;
  answer: (yes: boolean, remember: boolean) => void;
  saving: boolean;
}) {
  const [remember, setRemember] = useState(false);
  const id = useId();
  const link = prompt.kind === "proposal";
  return (
    <section className="space-y-2 border-b bg-muted/40 px-3 py-2 text-xs">
      <p className="wrap-anywhere" aria-live="polite">
        {link ? "Связать текущий проект Orca с" : "Переключиться на"}{" "}
        <strong>«{prompt.project.name}»</strong> ({prompt.project.workspaceName})?
      </p>
      <label htmlFor={id} className="flex items-center gap-2">
        <Checkbox id={id} checked={remember} onCheckedChange={setRemember} disabled={saving} />
        {link ? "Больше не предлагать" : "Запомнить для этого проекта"}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="xs" disabled={saving || (link && remember)} onClick={() => answer(true, remember)}>
          {link ? "Связать" : "Переключиться"}
        </Button>
        <Button variant="outline" size="xs" disabled={saving} onClick={() => answer(false, remember)}>
          {link ? "Не сейчас" : "Остаться"}
        </Button>
      </div>
    </section>
  );
}

/** Read one verified snapshot per change. Keep the current board until its replacement is ready. */
export function useWorkspaceNavigation(
  projects: ProjectRef[],
  current: string,
  busy: boolean,
  blocked: boolean,
  navigate: (id: string, signal: AbortSignal) => Promise<void>,
) {
  const trackingTree = useRef(false);
  const [focus, setFocus] = useState<FocusSnapshot | null>();
  const [prefs, setPrefs] = useState<WorkflowPreferences>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [warning, setWarning] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [generation, setGeneration] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const epoch = useRef<number | undefined>(undefined);
  const answerOnce = useRef<{ choiceKey: string; follow: boolean } | undefined>(undefined);
  const invalidate = useCallback(() => {
    pending.current?.abort();
    setFocus(undefined);
    setPrompt(undefined);
    setGeneration(value => value + 1);
  }, []);

  useEffect(() => {
    const subscription = window.orca?.plugin?.on("workflow.changed", ({ focusEpoch }) => {
      if (epoch.current !== undefined && focusEpoch < epoch.current) return;
      epoch.current = focusEpoch;
      invalidate();
    });
    return () => subscription?.dispose();
  }, [invalidate]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setPrompt(undefined);
    setWarning("");

    async function read() {
      const settings = await request("workflowPreferences", undefined, { signal });
      if (signal.aborted) return;
      setPrefs(settings);
      if (busy) return;
      if (blocked && !trackingTree.current) {
        setFocus(null);
        return;
      }
      if (settings.pin && !projects.some(project => project.id === settings.pin)) {
        setFocus(null);
        setWarning("Закреплённый проект недоступен. Открепите его или обновите список.");
        return;
      }
      if (!projects.length) return;
      if (settings.pin && settings.pin !== current) {
        setFocus(null);
        if (!blocked) await navigate(settings.pin, signal);
        return;
      }
      const snapshot: FocusSnapshot = await request("workspaceContext", undefined, { signal, timeoutMs: 110000 });
      if (signal.aborted || (epoch.current !== undefined && epoch.current > snapshot.focusEpoch)) return;
      epoch.current = snapshot.focusEpoch;
      trackingTree.current = !!snapshot.tree;
      // Opening and closing a form rechecks navigation but need not repeat the same reverse lookup.
      setFocus(previous => previous?.revision === snapshot.revision ? previous : snapshot);
      if (blocked || settings.pin || (current && snapshot.manualProjectId === current)) return;
      const { match, revision } = snapshot;
      if (match.kind === "ambiguous") {
        setWarning("Подходят несколько проектов. Выберите проект вручную.");
        return;
      }
      if (!("kaneoId" in match)) return;
      const project = projects.find(entry => entry.id === match.kaneoId);
      if (!project) return;
      // Ignore transient invalidations when the live workspace and the proposed pair are unchanged.
      const choiceKey = JSON.stringify([snapshot.selectionEpoch, match.kaneoId, match.orcaId, settings.revision]);
      if (match.kind === "confirmed") {
        if (current === project.id) return;
        const override = projectMode(settings.overrides, project.id);
        const mode = override === "inherit" ? settings.mode : override;
        const once = answerOnce.current?.choiceKey === choiceKey ? answerOnce.current : undefined;
        if (mode === "stay" || (once && !once.follow)) return;
        if (mode === "follow" || once?.follow) return navigate(project.id, signal);
      }
      setPrompt({ kind: match.kind, project, revision, choiceKey, orcaId: match.orcaId });
    }

    if (!saving) void read().catch((cause) => {
      if (!signal.aborted) {
        setFocus(null);
        setWarning(describeError(cause, "Проект можно выбрать вручную."));
      }
    });
    return () => controller.abort();
  }, [projects, current, generation, busy, blocked, navigate, saving]);

  async function save(change: WorkflowChange | (() => Promise<unknown>)) {
    if (!prefs || saving) return;
    pending.current?.abort();
    setSaving(true);
    setError("");
    try {
      if (typeof change === "function") await change();
      else setPrefs(await request("updateWorkflow", { revision: prefs.revision, change }));
    } catch (cause) {
      setError(describeError(cause, "Не удалось сохранить выбор."));
    } finally {
      setSaving(false);
      invalidate();
    }
  }

  function answer(yes: boolean, remember: boolean) {
    if (!prompt || blocked || saving) return;
    const { revision, project, orcaId } = prompt;
    if (prompt.kind === "proposal") {
      void save(() => request("workspaceChoice", {
        revision, kaneoId: project.id, orcaId,
        action: yes ? "confirm" : remember ? "hide" : "dismiss",
      }, { timeoutMs: 110000 }));
    } else if (remember) {
      void save({ kind: "override", projectId: project.id, mode: yes ? "follow" : "stay" });
    } else {
      answerOnce.current = { choiceKey: prompt.choiceKey, follow: yes };
      invalidate();
    }
  }

  return {
    tree: focus === undefined ? undefined :
      focus?.complete && focus.match.kind === "confirmed" && focus.match.kaneoId === current &&
      focus.tree?.environment === "local" && focus.tree.hostId === "local" &&
      focus.match.orcaId === focus.tree.projectId ? focus.tree : null,
    manual() {
      setError("");
      invalidate();
    },
    pinned: !!prefs?.pin,
    canPin: !!prefs && !saving && (!!prefs.pin || projects.some(project => project.id === current)),
    togglePin: () => void save({ kind: "pin", projectId: prefs?.pin ? "" : current }),
    banner: (
      <>
        {(error || warning) && <p className="border-b px-3 py-2 text-xs" role="status">{error || warning}</p>}
        {prompt && !blocked && <Question key={prompt.revision} prompt={prompt} answer={answer} saving={saving} />}
      </>
    ),
  };
}
