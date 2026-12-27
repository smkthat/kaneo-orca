/** The status item uses the account index, never a filtered panel or a complete board. */
import type { OrcaWorkerApi } from 'orca/worker'
import { getTaskSummary, type Config, type Project } from './api.ts'
import { displayBranch } from './git-ref.ts'
import { createDelivery } from './navigation-delivery.ts'
import type { NavigationTarget, NavigationIntent, NavigationGuard, NavigationEntry } from './protocol.ts'
import { taskKey } from './task-reader.ts'
import type { registerTaskWorkflow } from './task-workflow.ts'
import type { registerTreeWorkflow } from './tree-workflow.ts'
import { attach, findLinks, labelTask, promote, sameTree, savedTaskKey } from './tree-links.ts'
import { currentIndex } from './tree-store.ts'
import { revision } from './workflow-preferences.ts'

const stale = 'Активное дерево или связи изменились. Вызовите команду ещё раз.'
const manual = 'Переход не подтверждён. Откройте панель Kaneo вручную и проверьте активное дерево.'
type Connection = Config & { connectionId: string }
export type NavigationHost = { open(signal: AbortSignal): Promise<void>; deadline?: number }

export function registerActiveTree<C extends Connection>(orca: OrcaWorkerApi, services: NavigationHost & {
  connection(): Promise<C | null>
  account(config: C): string
  projects(config: C, refresh: boolean, warn?: (message: string) => void, signal?: AbortSignal): Promise<Project[]>
  signal(signal: AbortSignal): AbortSignal
  workflow: ReturnType<typeof registerTaskWorkflow<C>>
  trees: ReturnType<typeof registerTreeWorkflow<C>>
}) {
  const { workflow, trees } = services
  let pending: AbortController | undefined
  let version = 0
  let verified: NavigationEntry | undefined

  async function resolve(intent: NavigationIntent, request: AbortSignal): Promise<NavigationTarget> {
    const signal = services.signal(request)
    const config = await services.connection()
    signal.throwIfAborted()
    if (!config) throw new Error('Подключите Kaneo в настройках панели.')
    const snapshot = await workflow.snapshot(config, signal, true, true)
    const { tree, match, focusEpoch } = snapshot
    if (!tree || !snapshot.complete || tree.environment !== 'local' || tree.hostId !== 'local') throw new Error(stale)
    const projectId = match.kind === 'confirmed' ? match.kaneoId : ''
    const { data, links } = await trees.reverse(config, tree, signal)
    const focus = revision(config.connectionId, tree, focusEpoch, match, snapshot.branch)
    const common = {
      connectionId: config.connectionId, focus, tree, projectId, revision: links.revision,
      branch: displayBranch(snapshot.branch ?? ''), entries: [] as NavigationEntry[],
    }
    const primary = links.primary
    if (links.complete && primary) {
      const project = (await services.projects(config, false, undefined, signal)).find(row => row.id === primary.projectId)
      if (!project) throw new Error(stale)
      const task = await getTaskSummary(config, primary.projectId, primary.taskId, signal)
      if (task.id !== primary.taskId) throw new Error(stale)
      common.entries.push({ ...primary, primary: true, key: taskKey(task, project), title: task.title })
    }
    if (links.complete) {
      for (const task of links.tasks) {
        if (primary && primary.projectId === task.projectId && primary.taskId === task.taskId) continue
        common.entries.push({ ...task, primary: false, key: savedTaskKey(data, task), title: '' })
      }
    }
    if (!(await currentIndex(orca.storage, services.account(config), data)) || focusEpoch !== workflow.epoch()) {
      throw new Error(stale)
    }
    signal.throwIfAborted()
    if (!common.entries.length) {
      return { ...common, mode: !projectId ? 'setup' : links.complete ? 'search' : 'migrate' }
    }
    return { ...common, mode: primary && (intent === 'primary' || common.entries.length === 1) ? 'card' : 'list' }
  }

  const delivery = createDelivery({
    ...services, resolve, probe: () => orca.panels.post('navigation.probe', {}),
    accepted(target) {
      pending?.abort()
      show(++version, target)
    },
  })
  const canUpdate = orca.host.has('statusBar.update')
  let published = Promise.resolve()
  function publish(key: number, text: string, icon: 'warning' | 'blocks' | 'add', tooltip: string, visible = true) {
    if (!canUpdate) return
    published = published.then(async () => {
      if (key !== version) return
      await orca.host.call('statusBar.update', { id: 'active-tree', text, icon, tooltip, visible })
    }).catch(() => {})
  }

  function show(key: number, target: NavigationTarget) {
    const primary = target.entries.find(row => row.primary)
    verified = primary
    if (primary) {
      const extra = target.entries.length - 1
      const suffix = extra ? ' +' + extra : ''
      const label = primary.key.slice(0, 64 - suffix.length)
      publish(key, label + suffix, 'blocks', label + ' · Дополнительных сохранённых связей: ' + extra)
    } else if (target.mode === 'search') publish(key, 'Kaneo', 'add', 'Привязать задачу к активному дереву')
    else publish(key, 'Kaneo', 'warning', target.mode === 'setup'
      ? 'Настроить привязку проекта' : 'Проверить связи и выбрать основную задачу')
  }

  function refresh() {
    pending?.abort()
    pending = new AbortController()
    const { signal } = pending
    verified = undefined
    const key = ++version
    publish(key, 'Kaneo', 'blocks', 'Проверяем связи активного дерева…')
    void resolve('links', signal).then(target => {
      if (!signal.aborted) show(key, target)
    }).catch(async () => {
      if (signal.aborted) return
      const connected = !!(await services.connection().catch(() => null))
      publish(key, 'Kaneo', 'warning', 'Не удалось проверить активное дерево или задачу.', connected)
    })
  }

  for (const intent of ['primary', 'links'] as const) {
    orca.commands.register('kaneo.' + intent, async (_, { signal }) => {
      const key = version
      const ok = await delivery.start(intent, signal)
      if (!signal.aborted && !ok && key === version) refresh()
      return ok ? 'Переход принят панелью Kaneo.' : manual
    })
  }
  orca.panels.handle('navigationReady', (input, { panel }) =>
    panel.surface === 'panel' && panel.contributionId === 'kaneo'
      ? delivery.ready(panel.id, input?.connectionId) : null)
  orca.panels.handle('navigationAccept', async (input, { panel }) => ({
    accepted: await delivery.accept(panel.id, input?.connectionId, input?.id),
  }))

  async function checked(input: NavigationGuard, intent: NavigationIntent, signal: AbortSignal, allowMigration = false) {
    const target = await resolve(intent, signal)
    if (input?.focus !== target.focus || input.connectionId !== target.connectionId ||
        (!allowMigration && input.revision !== target.revision)) throw new Error(stale)
    return target
  }

  // A full project read may have published imported records. It cannot change the active tree.
  orca.panels.handle('navigationRefresh', (input, request) => checked(input, input.intent, request.signal, true))
  orca.panels.handle('navigationEdit', async (input, request) => {
    // Cancel even a queued storage write if focus or project mapping changes.
    const signal = workflow.navigationSignal(request.signal)
    const initial = await checked(input, 'links', signal)
    if (input.kind === 'link') {
      if (initial.mode !== 'search' || initial.projectId !== input.projectId) throw new Error(stale)
    } else if (input.kind !== 'primary' || initial.mode !== 'list' || !initial.entries.some(row =>
      row.projectId === input.projectId && row.taskId === input.taskId)) throw new Error(stale)
    await trees.edit(input, signal, async (data, key, _, live) => {
      const current = await checked(input, 'links', live)
      if (input.kind === 'link') {
        if (current.mode !== 'search') throw new Error(stale)
        attach(data, input, current.tree, current.branch)
        labelTask(data, input, key)
        return current.tree
      }
      const edge = findLinks(data, input).find(link => link.tree && sameTree(link.tree, current.tree))
      if (!edge || current.mode !== 'list') throw new Error(stale)
      promote(data, input, edge.id)
    })
    return checked(input, 'links', signal, true)
  })
  function unavailable(projectId?: string, taskId?: string) {
    if (verified && projectId && (verified.projectId !== projectId || (taskId && verified.taskId !== taskId))) return
    pending?.abort()
    verified = undefined
    publish(++version, 'Kaneo', 'warning', 'Не удалось проверить доступ к задачам. Вызовите команду ещё раз.')
  }
  refresh()
  return {
    refresh, unavailable,
    checkProjects(rows: Project[]) {
      if (verified && !rows.some(row => row.id === verified?.projectId)) unavailable()
    },
    stop() { version++; verified = undefined; pending?.abort(); delivery.cancel() },
  }
}
