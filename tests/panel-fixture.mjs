// Run in a fresh tab before the panel starts, without a live Orca or Kaneo.
export function installOrca({ partial = false, rows, workspace = false, pin = "", theme = "dark", manual = "feature/{id}", pattern = "kaneo/{number}" } = {}) {
  const project = {
    id: "p",
    name: "Сервис",
    slug: "APP",
    workspaceId: "w",
    workspaceName: "Тест",
  };
  const taskRows = rows ?? [
    { title: "Проверить сборку" },
    { title: "Разобрать отзывы", mine: false, assignee: "Антон" },
  ];
  const tasks = taskRows.map((row, index) => ({
    id: "t" + (index + 1),
    number: index + 1,
    key: "APP-" + (index + 1),
    status: "todo",
    statusName: "В очереди",
    mine: true,
    priority: "high",
    assignee: "Ирина",
    labels: [],
    bucket: "tasks",
    ...row,
  }));
  const columns = [
    { id: "todo", name: "В очереди", position: 0, icon: null, isFinal: false },
    { id: "done", name: "Готово", position: 1, icon: null, isFinal: true },
  ];
  let link = partial || manual === null ? null : { kaneoId: "p", orcaId: "repo", pattern: manual };
  const repo = { id: "repo", label: "Сервис" };
  const other = { id: "other", label: "Чужой проект" };
  const chats = [{ id: "chat", label: "Ведение проекта" }];
  const alternate = { ...project, id: "q", name: "Планирование", slug: "PLAN" };
  const handlers = new Map();
  const preferences = { mode: "ask", overrides: {}, pin, dismissed: [], revision: "0" };
  let epoch = 0;
  let selectionEpoch = 0;
  let manualProjectId = "";
  let match = { kind: "none" };
  let revision = 0;
  const fixture = {
    manual: [],
    loaded: [],
    snapshots: 0,
    conflict() { revision++; },
    preferences,
    lateEvent() {
      handlers.get("workflow.changed")?.({ focusEpoch: ++epoch });
    },
    focus(kind) {
      manualProjectId = "";
      selectionEpoch++;
      match = kind === "none" || kind === "ambiguous" ? { kind } : { kind, kaneoId: "q", orcaId: "plan" };
      handlers.get("workflow.changed")?.({ focusEpoch: ++epoch });
    },
    sent: [],
    trees: [],
    copied: "",
    repoAvailable: partial,
    unknown: false,
    unexpected: [],
  };
  window.fixture = fixture;
  Object.defineProperty(navigator, "clipboard", {
    value: {
      async writeText(text) {
        fixture.copied = text;
      },
    },
  });
  const subscribe = () => ({ dispose() {} });
  window.orca = {
    storage: { get: async () => theme, onDidChange: subscribe },
    plugin: {
      on(name, fn) { handlers.set(name, fn); return { dispose() { handlers.delete(name); } }; },
      async request(name, input, options) {
        switch (name) {
          case "state":
            return {
              account: "Ирина",
              connected: true,
              apiUrl: "https://demo.invalid/api",
              webUrl: "https://demo.invalid",
              projectId: project.id,
            };
          case "workflowPreferences":
            return structuredClone(preferences);
          case "updateWorkflow": {
            if (input.revision !== preferences.revision) throw new Error("Conflict");
            const change = input.change;
            if (change.kind === "pin") preferences.pin = change.projectId;
            if (change.kind === "mode") preferences.mode = change.mode;
            if (change.kind === "override") {
              if (change.mode === "inherit") delete preferences.overrides[change.projectId];
              else preferences.overrides[change.projectId] = change.mode;
            }
            if (change.kind === "reset") preferences.dismissed = [];
            preferences.revision = String(Number(preferences.revision) + 1);
            handlers.get("workflow.changed")?.({ focusEpoch: epoch });
            return structuredClone(preferences);
          }
          case "workspaceContext":
            fixture.snapshots++;
            return { match, selectionEpoch, manualProjectId, focusEpoch: epoch, revision: String(epoch), complete: true, tree: null };
          case "workspaceChoice":
            if (input.action === "hide") preferences.dismissed = [{ kaneoId: "q", orcaId: "plan" }];
            fixture.focus(input.action === "confirm" ? "confirmed" : "none");
            return { links: link ? [link] : [], revision: String(++revision) };
          case "selectProject":
            manualProjectId = input.projectId;
            fixture.manual.push(input.projectId);
            return { projectId: input.projectId };
          case "projects":
            return { projects: workspace ? [project, alternate] : [project], warning: partial ? "Неполный список проектов" : "" };
          case "tasks":
            fixture.loaded.push(input.projectId);
            if (fixture.pause && input.projectId === "q") {
              await new Promise((resolve) => {
                fixture.resume = resolve;
                options.signal.addEventListener("abort", () => { fixture.aborted = true; });
              });
            }
            return { tasks, columns, includeSubtasks: true };
          case "taskRelations":
            return { relations: [] };
          case "detail":
            return {
              task: {
                ...tasks.find((task) => task.id === input.taskId),
                status: "done",
                statusName: "Готово",
                description: "Сверить список\r\nПриватная часть описания",
                url: "https://demo.invalid/task/" + input.taskId,
                labelsUnavailable: true,
              },
            };
          case "taskSupplement":
            return { activity: [], references: workspace && input.projectId === "p" ? [{
              id: "ref", key: "PLAN-2", projectId: "q", kind: "related", taskId: "t2", title: "Задача другого проекта",
              completed: false, assigned: false, assignee: "", status: "todo",
            }] : [] };
          case "linkedTrees":
            return {
              trees: fixture.trees
                .filter((tree) => tree.taskId === input.taskId)
                .map(() => ({
                  id: "tree",
                  environment: "local",
                  branch: "actual/app-1",
                  status: "available",
                })),
            };
          case "projectLinks":
            return { links: link ? [link] : [], revision: String(revision) };
          case "orcaProjects":
            return { projects: [repo, other] };
          case "saveProjectLink":
            if (input.revision !== String(revision)) throw new Error("Conflict");
            link = input;
            return { links: [link], revision: String(++revision) };
          case "removeProjectLink":
            if (input.revision !== String(revision)) throw new Error("Conflict");
            link = null;
            return { links: [], revision: String(++revision) };
          case "branchPattern":
            return { pattern, manual: link?.pattern };
          case "chats":
            return { supported: true, groups: [{ ...repo, chats }] };
          case "sendChat":
            fixture.sent.push({ input, options });
            if (fixture.unknown) return { unconfirmed: true, message: "Проверьте чат в Orca." };
            return { accepted: true, queued: false, requestId: "test" };
          case "worktreeEnvironments":
            return { environments: [{ id: "local", label: "Эта Orca" }] };
          case "worktreeOptions": {
            const targets = (fixture.repoAvailable ? [repo, other] : [other]).map((target) => ({
              id: "setup-" + target.id,
              projectId: target.id,
              label: target.label,
              hostId: "local",
              hostLabel: "Локальный компьютер",
            }));
            return { targets, parents: [], agents: [] };
          }
          case "createWorktree":
            if (fixture.delay) {
              await new Promise((resolve) => {
                fixture.finish = resolve;
              });
            }
            fixture.trees.push(input);
            return {
              worktreeId: "tree",
              branch: "actual/app-1",
              promptDelivered: fixture.delivered,
              message: fixture.delivered
                ? "Дерево создано."
                : "Дерево создано. Поручение не доставлено.",
            };
          default:
            fixture.unexpected.push(name);
            throw new Error("Неизвестный запрос тестовой панели " + name);
        }
      },
    },
  };
}
