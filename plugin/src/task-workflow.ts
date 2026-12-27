/** Coordinate focus, saved project pairs and follow settings in the trusted worker. */
import type { OrcaWorkerApi } from 'orca/worker'
import type { Project } from './api.ts'
import type * as hostCli from './chat.ts'
import { validRef } from './git-ref.ts'
import type { FocusSnapshot, LinkCatalog, ProjectLink } from './protocol.ts'
import { createFocus, resolveProject } from './workspace-context.ts'
import { preferences, revision, samePair, savePreference } from './workflow-preferences.ts'

type Connection = { connectionId: string }
type Services<C extends Connection> = {
  changed?(): void
  connection(): Promise<C>
  account(config: C): string
  serialize<T>(action: () => Promise<T>): Promise<T>
  projects(config: C, refresh: boolean, warn?: (message: string) => void, signal?: AbortSignal): Promise<Project[]>
  signal(request: AbortSignal): AbortSignal
}

const stale = 'Контекст изменился. Обновите список и повторите выбор.'

/** Keep the 0.3.0 secret format readable on rollback. An empty pattern inherits Kaneo. */
export function registerTaskWorkflow<C extends Connection>(orca: OrcaWorkerApi, cli: typeof hostCli, services: Services<C>) {
  const { connection, account, serialize, projects } = services
  const focus = createFocus(orca, cli.localInventory, services.changed)
  const dismissed = new Set<string>()
  let linksVersion = 0
  let mapping = new AbortController()
  let manual: { connectionId: string; epoch: number; projectId: string } | undefined

  /** Keep a manual override alive across panel mounts within this worker session. */
  function rememberManual(config: C, projectId: string, epoch: number) {
    manual = { connectionId: config.connectionId, projectId, epoch }
  }

  const notify = () => orca.panels.post('workflow.changed', { focusEpoch: focus.epoch() })
  const prefs = (config: C) => preferences(orca.storage, account(config), config.connectionId)
  const key = (config: C) => 'project-links-' + account(config)
  const catalog = (config: C, links: ProjectLink[]): LinkCatalog => ({
    links, revision: revision(config.connectionId, linksVersion, links),
  })

  async function linksFor(config: C) {
    const saved = await orca.secrets.get(key(config))
    const links: ProjectLink[] = saved ? JSON.parse(saved) : []
    return catalog(config, links.map(link => ({ ...link, pattern: link.pattern.replace('<id>', '{id}') })))
  }

  async function save(config: C, links: ProjectLink[]) {
    await orca.secrets.set(key(config), JSON.stringify(links))
    linksVersion++
    mapping.abort()
    mapping = new AbortController()
    services.changed?.()
    notify()
    return catalog(config, links)
  }

  async function verifyProject(config: C, id: string) {
    if (!id || !(await projects(config, false)).some(p => p.id === id)) throw new Error('Проект недоступен.')
  }

  orca.panels.handle('projectLinks', async () => linksFor(await connection()))
  orca.panels.handle('saveProjectLink', input => serialize(async () => {
    const config = await connection()
    const saved = await linksFor(config)
    if (input?.revision !== saved.revision) throw new Error(stale)
    const { kaneoId, orcaId } = input
    await verifyProject(config, kaneoId)
    if (typeof orcaId !== 'string' || !orcaId.trim() || orcaId.length > 2000 || typeof input.pattern !== 'string') {
      throw new Error('Проверьте проект Orca и шаблон ветки.')
    }
    const choices = await cli.listOrcaProjects('local')
    if (choices.filter(project => project.id === orcaId).length !== 1) {
      throw new Error('Выберите доступный локальный проект Orca.')
    }
    const pattern = input.pattern.trim().replace('<id>', '{id}')
    const parts = pattern.split('{id}')
    if (pattern && (pattern.length > 100 || parts.length !== 2 || !validRef(parts.join('infra-2')))) {
      throw new Error('Укажите шаблон Git-ветки с одним {id}, например task/{id}.')
    }
    return save(config, [...saved.links.filter(pair => pair.kaneoId !== kaneoId), { kaneoId, orcaId, pattern }])
  }))
  orca.panels.handle('removeProjectLink', input => serialize(async () => {
    const config = await connection()
    const saved = await linksFor(config)
    if (input?.revision !== saved.revision || !saved.links.some(link => link.kaneoId === input.kaneoId)) throw new Error(stale)
    return save(config, saved.links.filter(pair => pair.kaneoId !== input.kaneoId))
  }))

  orca.panels.handle('workflowPreferences', async () => prefs(await connection()))
  orca.panels.handle('updateWorkflow', input => serialize(async () => {
    const config = await connection()
    const current = await prefs(config)
    if (current.revision !== input?.revision) throw new Error(stale)
    const change = input.change
    if (change?.kind === 'override' || (change?.kind === 'pin' && change.projectId !== '')) {
      await verifyProject(config, change.projectId)
    }
    if (!['mode', 'override', 'pin', 'reset', 'treeLayout'].includes(change?.kind)) throw new Error('Неизвестная настройка.')
    const next = await savePreference(orca.storage, account(config), config.connectionId, current, change)
    notify()
    return next
  }))

  /** Revalidate a proposal against fresh catalogs and the same focus before accepting it. */
  async function snapshot(config: C, signal: AbortSignal, refresh: boolean, navigation = false): Promise<FocusSnapshot & { branch?: string }> {
    const version = linksVersion
    const [active, saved, settings] = await Promise.all([focus.read(signal), linksFor(config), prefs(config)])
    let complete = active.complete
    const tree = active.tree
    const entries = tree ? await projects(config, refresh, () => { complete = false }, signal) : []
    const candidate = tree && resolveProject({
      projectId: tree.projectId, groups: active.groups, projects: entries, links: saved.links, complete,
    })
    signal.throwIfAborted()
    if (active.focusEpoch !== focus.epoch() || version !== linksVersion) throw new Error(stale)
    const hidden = candidate?.kind === 'proposal' && (
      settings.dismissed.some(pair => samePair(pair, candidate)) ||
      dismissed.has(revision(account(config), candidate.kaneoId, candidate.orcaId))
    )
    const match = candidate && !hidden ? candidate : { kind: 'none' as const }
    const selectionEpoch = focus.selectionEpoch()
    const manualProjectId = manual?.connectionId === config.connectionId && manual.epoch === selectionEpoch
      ? manual.projectId : ''
    // Only opaque identifiers cross the bridge. CLI tree IDs can contain local paths.
    return {
      selectionEpoch, manualProjectId,
      ...(navigation ? { branch: active.branch } : {}),
      tree: tree && { ...tree, id: revision(tree.id) }, match, complete, focusEpoch: active.focusEpoch,
      revision: revision(saved.revision, settings.revision, active.focusEpoch, tree, match, complete,
        entries.find(project => 'kaneoId' in match && project.id === match.kaneoId)?.name),
    }
  }

  orca.panels.handle('workspaceContext', async (_, request) => {
    const signal = services.signal(request.signal)
    return snapshot(await connection(), signal, false)
  })
  orca.panels.handle('workspaceChoice', (input, request) => serialize(async () => {
    const config = await connection()
    const signal = services.signal(request.signal)
    const saved = await linksFor(config)
    const settings = await prefs(config)
    const current = await snapshot(config, signal, true)
    const { match } = current
    if (current.revision !== input?.revision || match.kind !== 'proposal' ||
        !samePair(match, input) || current.focusEpoch !== focus.epoch()) throw new Error(stale)
    signal.throwIfAborted()
    const { kaneoId, orcaId } = match
    if (input.action === 'confirm') return save(config, [...saved.links, { kaneoId, orcaId, pattern: '' }])
    if (input.action === 'hide') {
      await savePreference(orca.storage, account(config), config.connectionId, settings, { kind: 'hide', kaneoId, orcaId })
    } else if (input.action === 'dismiss') dismissed.add(revision(account(config), kaneoId, orcaId))
    else throw new Error('Неизвестное действие.')
    notify()
    return saved
  }))

  const navigationSignal = (signal: AbortSignal) => AbortSignal.any([signal, focus.signal(), mapping.signal])
  return { snapshot, navigationSignal, epoch: focus.epoch, linksFor, rememberManual, selectionEpoch: focus.selectionEpoch }
}
