/** The status item uses the account index, never a filtered panel or a complete board. */
import type { OrcaWorkerApi } from 'orca/worker'
import { getTaskSummary, KaneoHttpError, type Config, type Project } from './api.ts'
import type { createBoardPages } from './board-pages.ts'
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
  pages: ReturnType<typeof createBoardPages>['navigation']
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
  const trackedProjects = new Set<string>()
  let readingStatus = false

  async function resolve(intent: NavigationIntent, request: AbortSignal): Promise<NavigationTarget> {
    const signal = workflow.navigationSignal(services.signal(request))
    const config = await services.connection()
    signal.throwIfAborted()
    if (!config) throw new Error('Подключите Kaneo в настройках панели.')
    const snapshot = await workflow.snapshot(config, signal, true, true)
    const { tree, match, focusEpoch } = snapshot
    if (!tree || !snapshot.complete || tree.environment !== 'local' || tree.hostId !== 'local') throw new Error(stale)
    const projectId = match.kind === 'confirmed' ? match.kaneoId : ''
    const { data, links, covered, restricted, canSearch } = await trees.reverse(config, tree, signal)
    const projects = await services.projects(config, false, undefined, signal)
    const owners = new Map<string, Project | null>()
    for (const project of projects) owners.set(project.id, owners.has(project.id) ? null : project)
    if (links.tasks.some(task => !owners.get(task.projectId))) throw new Error(stale)
    const focus = revision(config.connectionId, tree, focusEpoch, match, snapshot.branch)
    const common = {
      connectionId: config.connectionId, focus, tree, projectId, revision: links.revision,
      branch: displayBranch(snapshot.branch ?? ''), entries: [] as NavigationEntry[],
    }
    let warning = !covered && links.tasks.length ? links.warning : covered && restricted
      ? 'Часть проектов недоступна. Показаны только связи с доступными проектами.'
      : undefined
    const primary = links.primary
    if (pending?.signal === request) track(projectId, links.tasks)
    if (primary) {
      const project = owners.get(primary.projectId)
      if (!project) throw new Error(stale)
      try {
        const task = await getTaskSummary(config, primary.projectId, primary.taskId, signal)
        common.entries.push({ ...primary, primary: true, key: taskKey(task, project), title: task.title })
      } catch (error) {
        signal.throwIfAborted()
        // Never expose a denied task. Other saved links can still be checked and promoted explicitly.
        if (intent !== 'links' || links.tasks.length < 2 || !(error instanceof KaneoHttpError) ||
            ![403, 404].includes(error.status)) throw error
        warning = 'Основная задача недоступна. Проверьте остальные связи и выберите другую основную задачу.'
      }
    }
    for (const task of links.tasks) {
      if (primary && primary.projectId === task.projectId && primary.taskId === task.taskId) continue
      common.entries.push({ ...task, primary: false, key: savedTaskKey(data, task), title: '' })
    }
    if (!(await currentIndex(orca.storage, services.account(config), data)) || focusEpoch !== workflow.epoch()) {
      throw new Error(stale)
    }
    signal.throwIfAborted()
    if (warning) {
      const openPrimary = intent === 'primary' && common.entries.some(entry => entry.primary)
      return { ...common, mode: openPrimary ? 'card' : 'list', warning }
    }
    if (!common.entries.length) {
      if (projectId && owners.get(projectId) && canSearch(projectId)) {
        return { ...common, mode: 'search', warning: 'Проверены не все старые связи. Выберите задачу вручную.' }
      }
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

  function track(projectId: string, entries: { projectId: string }[]) {
    trackedProjects.clear()
    if (projectId) trackedProjects.add(projectId)
    for (const entry of entries) trackedProjects.add(entry.projectId)
  }

  function show(key: number, target: NavigationTarget) {
    const primary = target.entries.find(row => row.primary)
    verified = primary
    track(target.projectId, target.entries)
    readingStatus = false
    if (target.warning) publish(key, 'Kaneo', 'warning', target.warning)
    else if (primary) {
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
    trackedProjects.clear()
    readingStatus = true
    const key = ++version
    publish(key, 'Kaneo', 'blocks', 'Проверяем связи активного дерева…')
    void resolve('links', signal).then(target => {
      if (!signal.aborted) show(key, target)
    }).catch(async () => {
      if (signal.aborted) return
      readingStatus = false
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
  const pageScope = (panelId: string, value: NavigationTarget) =>
    revision(panelId, value.connectionId, value.focus, value.revision, value.entries.map(row => [row.projectId, row.taskId]))
  const firstPage = (panelId: string, target: NavigationTarget) => services.pages(pageScope(panelId, target), target)

  orca.panels.handle('navigationReady', async (input, { panel, signal }) => {
    if (panel.surface !== 'panel' || panel.contributionId !== 'kaneo') return null
    const offer = await delivery.ready(panel.id, input?.connectionId, signal)
    return offer && { ...offer, target: firstPage(panel.id, offer.target) }
  })
  orca.panels.handle('navigationAccept', async (input, { panel, signal }) => ({
    accepted: await delivery.accept(panel.id, input?.connectionId, input?.id, signal),
  }))

  async function checked(input: NavigationGuard, intent: NavigationIntent, signal: AbortSignal,
    action: 'edit' | 'refresh' | 'page' = 'edit') {
    const key = version
    const target = await resolve(intent, signal).catch(error => {
      if (!signal.aborted && key === version) unavailable()
      throw error
    })
    if (target.warning && key === version && verified && action !== 'page') unavailable()
    if (input?.focus !== target.focus || input.connectionId !== target.connectionId ||
        (action !== 'refresh' && input.revision !== target.revision)) throw new Error(stale)
    return target
  }

  // A full project read may have published imported records. It cannot change the active tree.
  orca.panels.handle('navigationRefresh', async (input, request) =>
    firstPage(request.panel.id, await checked(input, input.intent, request.signal, 'refresh')))
  orca.panels.handle('navigationPage', async (input, { panel, signal }) => {
    if (typeof input?.cursor !== 'string' || !input.cursor) throw new Error(stale)
    const next = await checked(input, 'links', signal, 'page')
    const page = services.pages(pageScope(panel.id, next), input.cursor)
    if (page.warning !== next.warning || page.mode !== next.mode) throw new Error(stale)
    return page
  })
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
        return { relabeled: input, linked: current.tree }
      }
      const edge = findLinks(data, input).find(link => link.tree && sameTree(link.tree, current.tree))
      if (!edge || current.mode !== 'list') throw new Error(stale)
      promote(data, input, edge.id)
    })
    return firstPage(request.panel.id, await checked(input, 'links', signal, 'refresh'))
  })
  function unavailable(projectId?: string, taskId?: string) {
    if (projectId && trackedProjects.size && !trackedProjects.has(projectId)) return
    if (taskId && verified && verified.taskId !== taskId) return
    delivery.cancel()
    pending?.abort()
    readingStatus = false
    verified = undefined
    publish(++version, 'Kaneo', 'warning', 'Не удалось проверить доступ к задачам. Вызовите команду ещё раз.')
  }
  refresh()
  return {
    refresh, unavailable,
    checkProjects(rows: Project[]) {
      if (!rows.length || [...trackedProjects].some(id => rows.filter(row => row.id === id).length !== 1)) unavailable()
      else if (readingStatus) refresh()
    },
    checkTask(projectId: string, taskId: string, key: string) {
      if (verified?.projectId === projectId && verified.taskId === taskId && verified.key !== key) refresh()
    },
    checkBoard(projectId: string, rows: { id: string; key: string }[]) {
      if (verified?.projectId === projectId) {
        const row = rows.find(entry => entry.id === verified?.taskId)
        if (!row) unavailable(projectId)
        else if (row.key !== verified.key) refresh()
      } else if (readingStatus) refresh()
    },
    stop() {
      version++
      verified = undefined
      trackedProjects.clear()
      readingStatus = false
      pending?.abort()
      delivery.cancel()
    },
  }
}
