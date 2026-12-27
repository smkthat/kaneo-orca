// Run in a fresh tab before the panel starts, without a live Orca or Kaneo.
export function installOrca({ partial = false, rows, failViews = false, delayViews = false, boardTree = false, workspace = false, pin = "", theme = "dark", manual = "feature/{id}", pattern = "kaneo/{number}" } = {}) {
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
  const planning = tasks.map(task => ({
    ...task, key: "PLAN-" + task.number,
    title: task.number === 2 ? "Согласовать план" : "Проверить план " + task.number,
  }));
  const projectTasks = id => id === "q" ? planning : tasks;
  const handlers = new Map();
  const emit = (name, data) => {
    for (const listener of handlers.get(name) ?? []) listener(data);
  };
  const preferences = { mode: "ask", overrides: {}, pin, dismissed: [], revision: "0", treeLayout: "rows" };
  let epoch = 0;
  let selectionEpoch = 0;
  let manualProjectId = "";
  let match = boardTree ? { kind: "confirmed", kaneoId: "p", orcaId: "repo" } : { kind: "none" };
  const views = JSON.parse(sessionStorage.getItem("views") ?? "{}");
  const board = (project) => views[project] ??= {
    revision: "0", query: { text: "", scope: "tasks", mine: false, statuses: [], priorities: [],
      assigneeIds: [], labelIds: [], due: "any", sort: "priority", quick: "all" },
    defaultId: "", views: [], recent: [], pinned: [],
  };
  let revision = 0;
  let treeRevision = 0;
  const edges = [];
  function linkedWork({ projectId, taskId }) {
    return structuredClone({
      trees: edges.filter(row => row.projectId === projectId && row.taskId === taskId)
        .map(row => row.edge),
      revision: String(treeRevision),
      complete: !fixture.treeWarning,
      warning: fixture.treeWarning,
      pendingCheckId: fixture.pendingCheckId,
      layout: preferences.treeLayout,
    });
  }
  function addTree({ projectId, taskId }, edge) {
    edges.push({ projectId, taskId, edge });
    treeRevision++;
  }
  const fixture = {
    manual: [],
    navigations: [],
    actions: [],
    showNavigation(mode, accept = true) {
      const entry = (projectId, taskId, key, primary) => ({ projectId, taskId, key, title: "", primary });
      const entries = mode === "search" || mode === "setup" || mode === "migrate" ? []
        : [entry("q", "t2", "PLAN-2", true), entry("p", "t1", "APP-1", false)];
      const target = { connectionId: fixture.connectionId, projectId: "q", branch: "feat/PLAN-2", entries,
        focus: "a", revision: "links", tree: { id: "tree", hostId: "local", environment: "local", projectId: "repo" }, mode };
      fixture.navigation = { id: String(fixture.navigations.length + 1), intent: "links", target };
      fixture.allow = accept;
      fixture.offer = fixture.navigation;
      emit("navigation.probe", {});
    },
    failViews, delayViews, connectionId: "a",
    reconnect() {
      fixture.connectionId = "b";
      fixture.delayState = true;
      emit("connection.changed", {});
      fixture.changeBoard();
    },
    loaded: [],
    snapshots: 0,
    views, boardWrites: [], reverseReads: 0,
    staleBoard() { board("p").revision += "1"; },
    changeBoard(mine) {
      const current = board("p");
      if (mine !== undefined) current.query.mine = mine;
      current.pinned = ["t2"];
      current.revision += "1";
      emit("boardViews.changed", { connectionId: fixture.connectionId, projectId: "p", revision: current.revision });
    },
    conflict() { revision++; },
    preferences,
    lateEvent() {
      emit("workflow.changed", { focusEpoch: ++epoch });
    },
    focus(kind) {
      manualProjectId = "";
      selectionEpoch++;
      match = kind === "none" || kind === "ambiguous" ? { kind } : { kind, kaneoId: "q", orcaId: "plan" };
      emit("workflow.changed", { focusEpoch: ++epoch });
    },
    treeWrites: [],
    treeReads: 0,
    choices: [],
    changeLinks(rows, warning = "") {
      edges.length = 0;
      fixture.treeWarning = warning;
      treeRevision++;
      for (const edge of rows) addTree({ projectId: "p", taskId: "t1" }, edge);
      emit("treeLinks.changed");
    },
    changeLayout(layout) {
      preferences.treeLayout = layout;
      preferences.revision = String(Number(preferences.revision) + 1);
      emit("workflow.changed", { focusEpoch: epoch });
    },
    notifyLinks() { emit("treeLinks.changed"); },
    treeConflict() { treeRevision++; },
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
      on(name, fn) {
        const listeners = handlers.get(name) ?? new Set();
        handlers.set(name, listeners);
        listeners.add(fn);
        return { dispose() { listeners.delete(fn); } };
      },
      async request(name, input, options) {
        switch (name) {
          case "state":
            if (fixture.delayState) await new Promise(resolve => { fixture.finishState = resolve; });
            return {
              connectionId: fixture.connectionId,
              account: "Ирина",
              connected: true,
              apiUrl: "https://demo.invalid/api",
              webUrl: "https://demo.invalid",
              projectId: project.id,
            };
          case "navigationReady": {
            const offer = fixture.offer;
            fixture.offer = null;
            if (offer?.target.mode === "list") {
              const first = structuredClone(offer);
              fixture.nextNavigation = { ...first.target, entries: first.target.entries.splice(1) };
              first.target.cursor = "more";
              return first;
            }
            return structuredClone(offer ?? null);
          }
          case "navigationPage": {
            const next = fixture.nextNavigation;
            if (input.cursor !== "more" || !next || input.connectionId !== next.connectionId ||
                input.focus !== next.focus || input.revision !== next.revision) throw new Error("Invalid cursor");
            fixture.nextNavigation = undefined;
            return next;
          }
          case "navigationAccept":
            if (fixture.nextNavigation) throw new Error("Incomplete navigation");
            fixture.navigations.push(input.id);
            if (fixture.delayAcceptance) await new Promise(resolve => { fixture.accept = resolve; });
            if (fixture.hideOnAccept) {
              fixture.hideOnAccept = false;
              Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
              document.dispatchEvent(new Event("visibilitychange"));
            }
            return { accepted: fixture.allow && input.id === fixture.navigation.id };
          case "navigationRefresh": {
            const { target } = fixture.navigation;
            if (target.mode === "migrate") target.mode = "search";
            return structuredClone(target);
          }
          case "navigationEdit": {
            fixture.actions.push(input);
            const { target } = fixture.navigation;
            if (input.kind === "primary") {
              for (const row of target.entries) row.primary = row.projectId === input.projectId && row.taskId === input.taskId;
            } else {
              target.mode = "card";
              target.entries = [{ projectId: input.projectId, taskId: input.taskId, primary: true, key: "PLAN-2", title: "" }];
            }
            return structuredClone(target);
          }
          case "boardViews":
            if (fixture.failViews) throw new Error("Сбой чтения выборок.");
            if (fixture.delayViews) {
              fixture.delayViews = false;
              await new Promise(resolve => { fixture.finishRead = resolve; });
            }
            if (fixture.delayState && input.connectionId !== fixture.connectionId) fixture.unexpected.push(name);
            return structuredClone(board(input.projectId));
          case "changeBoardViews": {
            fixture.boardWrites.push(input.change.kind);
            const current = board(input.projectId);
            if (fixture.hold === input.change.kind) {
              fixture.hold = "";
              await new Promise(resolve => { fixture.resumeWrite = resolve; });
            }
            if (input.change.kind !== "visit" && input.revision !== current.revision) throw new Error("Выборки изменились.");
            const change = input.change;
            const id = change.taskId;
            const present = current.pinned.includes(id);
            if (change.kind === "query") current.query = { ...change.query, text: "" };
            if (change.kind === "favorite" && change.pinned !== present) current.pinned = present
              ? current.pinned.filter(t => t !== id) : [...current.pinned, id];
            if (change.kind === "visit") current.recent = [id, ...current.recent.filter(t => t !== id)].slice(0, 12);
            if (change.kind === "create") current.views.push({ ...change, id: "v" + current.revision });
            if (change.kind === "rename") current.views.find(v => v.id === change.id).name = change.name;
            if (change.kind === "delete") {
              current.views = current.views.filter(v => v.id !== change.id);
              if (change.id === current.defaultId) current.defaultId = "";
            }
            if (change.kind === "default") current.defaultId = change.id;
            current.revision = String(Number(current.revision) + 1);
            sessionStorage.setItem("views", JSON.stringify(views));
            emit("boardViews.changed", { connectionId: fixture.connectionId, projectId: input.projectId, revision: current.revision });
            return structuredClone(current);
          }
          case "linkedTasks":
            fixture.reverseReads++;
            return { complete: !fixture.treeWarning, checkedProject: input.projectId === fixture.checkedProject ? input.projectId : undefined, tasks: [
              { projectId: "p", taskId: "t2" }, { projectId: "q", taskId: "t1" },
            ] };
          case "workflowPreferences":
            if (fixture.failPreferences) throw new Error("Сбой чтения настроек.");
            return structuredClone(preferences);
          case "updateWorkflow": {
            if (input.revision !== preferences.revision) throw new Error("Conflict");
            const change = input.change;
            if (change.kind === "treeLayout") preferences.treeLayout = change.layout;
            if (change.kind === "pin") preferences.pin = change.projectId;
            if (change.kind === "mode") preferences.mode = change.mode;
            if (change.kind === "override") {
              if (change.mode === "inherit") delete preferences.overrides[change.projectId];
              else preferences.overrides[change.projectId] = change.mode;
            }
            if (change.kind === "reset") preferences.dismissed = [];
            preferences.revision = String(Number(preferences.revision) + 1);
            emit("workflow.changed", { focusEpoch: epoch });
            return structuredClone(preferences);
          }
          case "workspaceContext":
            fixture.snapshots++;
            return { match, selectionEpoch, manualProjectId, focusEpoch: epoch, revision: String(epoch), complete: true, tree: boardTree ? { environment: "local", hostId: "local", projectId: "repo", id: "tree" } : null };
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
            return { tasks: projectTasks(input.projectId), columns, includeSubtasks: true };
          case "taskRelations":
            return { relations: [] };
          case "detail":
            if (fixture.deny === input.taskId) throw new Error("Карточка недоступна.");
            return {
              task: {
                ...projectTasks(input.projectId).find((task) => task.id === input.taskId),
                status: "done",
                statusName: "Готово",
                description: "Сверить список\r\nПриватная часть описания",
                url: "https://demo.invalid/" + (input.projectId === "q" ? "plan/" : "") + "task/" + input.taskId,
                labelsUnavailable: true,
              },
            };
          case "taskSupplement":
            return { activity: [], references: workspace && input.projectId === "p" ? [{
              id: "ref", key: "PLAN-2", projectId: "q", kind: "related", taskId: "t2", title: "Задача другого проекта",
              completed: false, assigned: false, assignee: "", status: "todo",
            }] : [] };
          case "linkedWork": {
            fixture.treeReads++;
            const page = linkedWork(input);
            if (page.trees.length < 5) return page;
            if (input.cursor === "remaining") return { ...page, trees: page.trees.slice(1) };
            const first = page.trees[0];
            if (input.cursor === "tail") {
              first.replacements = first.replacements.slice(1);
              return { ...page, trees: [first], cursor: "remaining" };
            }
            first.replacements = first.replacements.slice(0, 1);
            return { ...page, trees: [first], cursor: "tail" };
          }
          case "confirmTreeCheck":
            if (input.checkId !== fixture.pendingCheckId || input.revision !== String(treeRevision)) throw new Error("Conflict");
            fixture.pendingCheckId = undefined;
            fixture.treeWarning = "";
            return linkedWork(input);
          case "treeChoices":
            return structuredClone({ choices: fixture.choices });
          case "linkExistingTree":
          case "setPrimaryTask":
          case "unlinkTaskTree": {
            fixture.treeWrites.push(structuredClone({ name, input }));
            if (input.revision !== String(treeRevision)) throw new Error("Связи изменились.");
            if (name === "linkExistingTree") {
              const choice = fixture.choices.find(({ tree }) =>
                ["environment", "hostId", "projectId", "id"].every(key => tree[key] === input.tree[key]));
              if (!choice) throw new Error("Дерево недоступно.");
              addTree(input, {
                id: "added", environment: choice.tree.environment, tree: choice.tree,
                branch: choice.branch, primary: true, unresolved: false, status: "available", replacements: [],
              });
            } else {
              const index = edges.findIndex(row => row.projectId === input.projectId &&
                row.taskId === input.taskId && row.edge.id === input.edgeId);
              if (index < 0) throw new Error("Связь недоступна.");
              if (name === "unlinkTaskTree") {
                edges.splice(index, 1);
              } else {
                if (fixture.navigation) {
                  const { target } = fixture.navigation;
                  target.revision += "1";
                  for (const row of target.entries) row.primary = row.projectId === input.projectId && row.taskId === input.taskId;
                }
                edges[index].edge.primary = true;
                edges[index].edge.unresolved = false;
              }
              treeRevision++;
            }
            emit("treeLinks.changed");
            return linkedWork(input);
          }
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
            addTree(input, {
              id: "created", environment: "local", branch: "actual/app-1", status: "available",
              tree: { id: "tree", environment: "local", hostId: "local", projectId: input.orcaProjectId },
              primary: true, unresolved: false, replacements: [],
            });
            emit("treeLinks.changed");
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
