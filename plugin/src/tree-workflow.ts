/** Bind account-local worktree links to verified Kaneo tasks and Orca inventory. */
import type { OrcaWorkerApi } from 'orca/worker'
import type { Config, Project, Task } from './api.ts'
import type * as hostCli from './chat.ts'
import type { createBoardPages } from './board-pages.ts'
import { displayBranch } from './git-ref.ts'
import type { LinkedWork, TaskSelection, TreeChoice, TreeRef } from './protocol.ts'
import { creationJournal } from './tree-recovery.ts'
import { taskKey } from './task-reader.ts'
import {
  attach, availability, detach, findLinks, labelTask, legacyCovered, loadIndex, migrateBoard,
  promote, reverseLinks, sameTree, saveIndex, treeKey, type Inventory,
} from './tree-links.ts'
import { currentIndex, type TreeIndex } from './tree-store.ts'
import { preferences, revision } from './workflow-preferences.ts'
import { identifyLocal } from './workspace-context.ts'

type Connection = Config & { connectionId: string }
type Services<C extends Connection> = {
  pages: ReturnType<typeof createBoardPages>['linkedWork']
  changed?(): void
  connection(): Promise<C>
  account(config: C): string
  serialize<T>(action: () => Promise<T>): Promise<T>
  projects(config: C, refresh: boolean, warn?: (message: string) => void, signal?: AbortSignal): Promise<Project[]>
  summary(config: C, project: Project, taskId: string, signal: AbortSignal): Promise<Task>
  signal(request: AbortSignal): AbortSignal
}
const stale = 'Связи изменились. Обновите список и повторите выбор.'
const incomplete = 'Проверены не все связи. Обновите доску исходного проекта и проверьте доступность Orca.'
const stamp = (config: Connection, data: TreeIndex) => revision(config.connectionId, data.generation)

function inventoryReader(cli: typeof hostCli) {
  let allowed: Promise<string[]> | undefined
  const loaded = new Map<string, Promise<Inventory>>()
  return async (environment: string) => {
    if (environment !== 'local') {
      allowed ??= cli.listWorktreeEnvironments().then(rows => rows.map(row => row.id))
      if (!(await allowed).includes(environment)) throw new Error('Окружение недоступно.')
    }
    if (!loaded.has(environment)) loaded.set(environment, cli.listKnownWorktrees(environment))
    return loaded.get(environment)!
  }
}

/** Rebuild candidates from all three sources on save, never from a branch or a panel label. */
async function choices(orca: OrcaWorkerApi, cli: typeof hostCli, key: string, signal: AbortSignal) {
  const unavailable = { choices: [], warning: 'Не удалось проверить локальные рабочие деревья Orca.' }
  if (!orca.grantedCapabilities?.includes('workspace:read') ||
      !orca.host?.has?.('workspace.list') || !orca.host.has('project.list')) return unavailable
  const [workspaces, repos, inventory] = await Promise.all([
    orca.host.call('workspace.list', undefined, { signal }),
    orca.host.call('project.list', undefined, { signal }),
    cli.localInventory(),
  ])
  signal.throwIfAborted()
  if (workspaces.truncated || repos.truncated || !inventory.complete) return unavailable
  const result: TreeChoice[] = []
  for (const workspace of workspaces.workspaces) {
    const row = identifyLocal(workspace.id, workspaces.workspaces, repos.projects, inventory)
    if (!row) continue
    const group = inventory.projects.find(p => p.id === row.projectId)
    const source = inventory.trees.find(t => t.id === row.id && t.hostId === row.hostId && t.projectId === row.projectId)
    if (!source) continue
    const branch = displayBranch(typeof source.branch === 'string' ? source.branch : '')
    const tree = { ...row, id: revision(row.id) }
    const label = String(group?.displayName || row.projectId) + ' · ' + tree.id.slice(0, 8)
    const suggested = branch.toLowerCase().split(/[^a-z0-9-]+/).some(part => part === key.toLowerCase() ||
      part.startsWith(key.toLowerCase() + '-'))
    result.push({ tree, label, branch, suggested })
  }
  return { choices: result }
}

export function registerTreeWorkflow<C extends Connection>(orca: OrcaWorkerApi, cli: typeof hostCli, services: Services<C>) {
  const { connection, account, serialize, projects } = services
  const { storage } = orca
  const pageScope = (config: C, task: TaskSelection) => revision(config.connectionId, task.projectId, task.taskId)
  const failedImports = new Set<string>()
  const checkedBoards = new Map<string, string>()
  const journal = creationJournal(storage)
  // Serialize the check and reservation across panels. Restarting cannot make a lost receipt safe to retry.
  const reserve = (config: C, task: TaskSelection, target: Omit<TreeRef, 'id'>) => serialize(async () => {
    const scope = account(config)
    if (await journal.matching(scope, task)) {
      throw new Error('Проверьте предыдущее создание в Orca и подтвердите проверку в разделе «Рабочие деревья».')
    }
    return journal.begin(scope, task, target)
  })
  const notify = () => {
    orca.panels.post('treeLinks.changed', {})
    services.changed?.()
  }
  const snapshot = (config: C) => serialize(() => loadIndex(storage, account(config)))

  // Protect freshly verified labels only for the lifetime of overlapping board requests.
  const reading = new Set<Set<string>>()
  async function withBoardRead<T>(load: (edited: ReadonlySet<string>) => Promise<T>) {
    const edited = new Set<string>()
    reading.add(edited)
    try { return await load(edited) } finally { reading.delete(edited) }
  }
  function protect(scope: string, task: TaskSelection) {
    const key = treeKey(scope, task.projectId, task.taskId)
    for (const edited of reading) edited.add(key)
  }

  async function importBoard(config: C, projectId: string, tasks: { id: string; key: string }[],
    signal: AbortSignal, current: () => boolean, edited: ReadonlySet<string>) {
    const scope = account(config)
    const key = scope + ':' + projectId
    try {
      // Two panels can import the same generation. Recompute once against the winner, never overwrite it.
      const read = inventoryReader(cli)
      const attempt = async () => {
        const data = await snapshot(config)
        if (!current()) return false
        const result = await migrateBoard(storage, scope, projectId, tasks, data, read, signal, edited)
        signal.throwIfAborted()
        return serialize(async () => {
          if (!await currentIndex(storage, scope, data)) return null
          if (!current()) return false
          if (result.changed) await saveIndex(storage, scope, data, signal)
          return result
        })
      }
      const result = await attempt() ?? await attempt()
      signal.throwIfAborted()
      if (result === false) return
      if (!result) throw new Error(stale)
      const wasIncomplete = failedImports.has(key)
      const firstCheck = result.complete && checkedBoards.get(key) !== config.connectionId
      if (result.complete) {
        checkedBoards.set(key, config.connectionId)
        failedImports.delete(key)
      } else failedImports.add(key)
      if (firstCheck || result.changed || result.complete === wasIncomplete) notify()
    } catch {
      signal.throwIfAborted()
      if (current() && !failedImports.has(key)) {
        failedImports.add(key)
        notify()
      }
    }
  }

  /** Creation has already happened, even if the panel disconnected during the CLI call. */
  async function created(config: C, task: TaskSelection, key: string, tree: TreeRef, branch: string,
    receipt: Awaited<ReturnType<typeof reserve>>) {
    const scope = account(config)
    try {
      await serialize(async () => {
        const data = await loadIndex(storage, scope)
        attach(data, task, tree, branch, 'created')
        labelTask(data, task, key)
        await saveIndex(storage, scope, data)
        protect(scope, task)
      })
    } catch {
      await receipt.interrupted(tree.id)
      notify()
      return false
    }
    await receipt.commit()
    notify()
    return true
  }

  async function access(config: C, task: TaskSelection, signal: AbortSignal) {
    const catalog = await projects(config, false, undefined, signal)
    const project = catalog.find(p => p.id === task?.projectId)
    if (!project || typeof task?.taskId !== 'string' || !task.taskId.trim()) throw new Error('Задача недоступна.')
    return { project, visible: new Set(catalog.map(p => p.id)) }
  }

  async function readWork(config: C, task: TaskSelection, data: TreeIndex, visible: Set<string>,
    signal: AbortSignal): Promise<LinkedWork> {
    const scope = account(config)
    const read = inventoryReader(cli)
    const trees = findLinks(data, task)
    const source = treeKey(scope, task.projectId, task.taskId)
    const pending = await journal.matching(scope, task)
    let complete = !pending && !failedImports.has(scope + ':' + task.projectId) &&
      await legacyCovered(storage, scope, data, source)
    await Promise.all(trees.map(async edge => {
      if (!edge.tree) complete = false
      else {
        const inventory = await read(edge.environment).catch(() => null)
        Object.assign(edge, availability(edge.tree, edge.branch, inventory))
        if (edge.status === 'unknown') complete = false
      }
      const allowed = edge.replacements.filter(t => visible.has(t.projectId))
      if (allowed.length !== edge.replacements.length) complete = false
      edge.replacements = allowed
    }))
    const { treeLayout } = await preferences(storage, scope, config.connectionId)
    signal.throwIfAborted()
    if (complete) complete = await currentIndex(storage, scope, data)
    signal.throwIfAborted()
    const warning = !pending ? incomplete : !pending.checkId ? 'Orca создаёт рабочее дерево…'
      : (pending.unknown ? 'ID дерева не сохранён. ' : 'Связь с созданным деревом не сохранена. ') +
        'Проверьте результат в Orca. По возможности привяжите дерево вручную. Подтверждение только снимет предупреждение.'
    return services.pages(pageScope(config, task), {
      trees, complete, layout: treeLayout, revision: stamp(config, data), ...(!complete && { warning }),
      ...(pending?.checkId && { pendingCheckId: pending.checkId }),
    })
  }

  orca.panels.handle('linkedWork', async (task, request) => {
    const signal = services.signal(request.signal)
    const config = await connection()
    const { project, visible } = await access(config, task, signal)
    signal.throwIfAborted()
    if (task.cursor !== undefined) {
      if (typeof task.cursor !== 'string') throw new Error('Проверьте курсор.')
      return services.pages(pageScope(config, task), task.cursor)
    }
    await services.summary(config, project, task.taskId, signal)
    return readWork(config, task, await snapshot(config), visible, signal)
  })

  orca.panels.handle('treeChoices', async (task, request) => {
    const signal = services.signal(request.signal)
    const config = await connection()
    const { project } = await access(config, task, signal)
    const summary = await services.summary(config, project, task.taskId, signal)
    return choices(orca, cli, taskKey(summary, project), signal)
  })

  async function reverse(config: C, tree: TreeRef, signal: AbortSignal) {
    if (!tree || ![tree.environment, tree.hostId, tree.projectId, tree.id].every(x => typeof x === 'string' && x)) {
      throw new Error('Укажите рабочее дерево.')
    }
    const data = await snapshot(config)
    const result = reverseLinks(data, tree)
    const scope = account(config)
    const pending = await journal.matching(scope, undefined, tree)
    const covered = !pending && ![...failedImports].some(key => key.startsWith(scope + ':')) &&
      await legacyCovered(storage, scope, data)
    let partial = false
    const catalog = await projects(config, false, () => { partial = true }, signal)
    const visible = new Set(catalog.map(p => p.id))
    const tasks = result.tasks.filter(t => visible.has(t.projectId))
    const restricted = tasks.length !== result.tasks.length
    const primary = result.primary && visible.has(result.primary.projectId) ? result.primary : null
    const current = !partial && await currentIndex(storage, scope, data)
    const complete = current && covered
    // A verified board can be searched manually even if another project has unresolved links.
    const canSearch = (projectId: string) => current && !complete && !pending && !restricted &&
      catalog.filter(project => project.id === projectId).length === 1 &&
      !failedImports.has(scope + ':' + projectId) && checkedBoards.get(scope + ':' + projectId) === config.connectionId &&
      !Object.values(data.groups).some(group => !group.tree && group.tasks.some(task => task.projectId === projectId))
    signal.throwIfAborted()
    // A covered index can still contain links to projects the account can no longer read.
    return { data, covered: complete, restricted, canSearch, links: {
      tasks, primary, connectionId: config.connectionId, revision: stamp(config, data), complete: complete && !restricted,
      ...((!complete || restricted) && { warning: incomplete }),
    } }
  }

  orca.panels.handle('linkedTasks', async (input, request) => {
    const signal = services.signal(request.signal)
    const { links, canSearch } = await reverse(await connection(), input?.tree, signal)
    // Keep global coverage conservative. Only the requested, checked board can use these rows.
    return input.projectId && canSearch(input.projectId) ? { ...links, checkedProject: input.projectId } : links
  })

  orca.panels.handle('confirmTreeCheck', async (input, request) => {
    const signal = services.signal(request.signal)
    const config = await connection()
    const { project, visible } = await access(config, input, signal)
    await services.summary(config, project, input.taskId, signal)
    const data = await serialize(async () => {
      const current = await loadIndex(storage, account(config))
      signal.throwIfAborted()
      if (input.revision !== stamp(config, current)) throw new Error(stale)
      await journal.confirm(account(config), input, input.checkId)
      return current
    })
    notify()
    return readWork(config, input, data, visible, signal)
  })

  type Edit = TaskSelection & { revision: string }
  type EditResult = { relabeled: TaskSelection; linked?: TreeRef } | void
  async function edit(task: Edit, request: AbortSignal,
    apply: (data: TreeIndex, key: string, visible: Set<string>, signal: AbortSignal, config: C) => Promise<EditResult>) {
    const signal = services.signal(request)
    const config = await connection()
    const data = await snapshot(config)
    signal.throwIfAborted()
    if (task?.revision !== stamp(config, data)) throw new Error(stale)
    const { project, visible } = await access(config, task, signal)
    const summary = await services.summary(config, project, task.taskId, signal)
    const key = taskKey(summary, project)
    const result = await apply(data, key, visible, signal, config)
    await serialize(async () => {
      await saveIndex(storage, account(config), data, signal)
      if (result) protect(account(config), result.relabeled)
      if (result?.linked) await journal.recover(account(config), task, result.linked).catch(() => undefined)
    })
    notify()
    return readWork(config, task, data, visible, signal)
  }

  orca.panels.handle('linkExistingTree', (input, request) => edit(input, request.signal,
    async (data, key, _, signal) => {
      const list = await choices(orca, cli, key, signal)
      const choice = list.choices.find(row => input.tree && sameTree(row.tree, input.tree))
      if (!choice) throw new Error('Дерево недоступно. Обновите список.')
      attach(data, input, choice.tree, choice.branch)
      labelTask(data, input, key)
      return { relabeled: input, linked: choice.tree }
    }))

  orca.panels.handle('setPrimaryTask', (input, request) => edit(input, request.signal, async data => {
    const edge = findLinks(data, input).find(link => link.id === input.edgeId)
    if (!edge?.tree || availability(edge.tree, edge.branch,
      await inventoryReader(cli)(edge.environment)).status !== 'available') throw new Error('Проверьте доступность дерева.')
    promote(data, input, input.edgeId)
  }))

  orca.panels.handle('unlinkTaskTree', (input, request) => edit(input, request.signal,
    async (data, _, visible, signal, config) => {
      const edge = findLinks(data, input).find(link => link.id === input.edgeId)
      if (edge?.replacements.some(t => !visible.has(t.projectId))) throw new Error('Не все связанные проекты доступны.')
      // Mutate the isolated snapshot only. A denied successor must never be published.
      const next = detach(data, input, input.edgeId, input.replacement)
      if (next) {
        const { project } = await access(config, next, signal)
        const summary = await services.summary(config, project, next.taskId, signal)
        labelTask(data, next, taskKey(summary, project))
        return { relabeled: next }
      }
    }))

  return { withBoardRead, importBoard, reserve, created, reverse, edit, notify }
}
