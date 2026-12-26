// Run in a fresh tab before the panel starts, without a live Orca or Kaneo.
export function installOrca({ partial = false, rows } = {}) {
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
  let link = partial ? null : { kaneoId: "p", orcaId: "repo", pattern: "feature/{id}" };
  const repo = { id: "repo", label: "Сервис" };
  const other = { id: "other", label: "Чужой проект" };
  const chats = [{ id: "chat", label: "Ведение проекта" }];
  const fixture = {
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
    storage: { get: async () => null, onDidChange: subscribe },
    plugin: {
      on: subscribe,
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
          case "projects":
            return { projects: [project], warning: partial ? "Неполный список проектов" : "" };
          case "tasks":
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
            return { activity: [], references: [] };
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
            return { links: link ? [link] : [] };
          case "orcaProjects":
            return { projects: [repo, other] };
          case "saveProjectLink":
            link = input;
            return { links: [link] };
          case "branchPattern":
            return { pattern: "kaneo/{number}", manual: link?.pattern };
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
