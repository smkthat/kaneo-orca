/** Resolve local worktrees using Orca's workspace, repository and CLI group identities. */
import type { HostResult } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { localInventory } from './chat.ts'
import type { ProjectLink, ProjectMatch, ProjectRef, TreeRef } from './protocol.ts'

type Inventory = Awaited<ReturnType<typeof localInventory>>
type Workspaces = HostResult<'workspace.list'>['workspaces']
type Repositories = HostResult<'project.list'>['projects']

/** Ignore folders, remote copies, truncated lists and colliding workspace selectors. */
function verifiedLocal(id: string, workspaces: Workspaces, repos: Repositories, inventory: Inventory) {
  if (!id || !inventory.complete) return null
  const matches = workspaces.filter(row => row.id === id)
  const workspace = matches[0]
  if (matches.length !== 1 || workspace.kind !== 'worktree' || workspace.hostId !== 'local' ||
      !workspace.projectId || !workspace.path) return null
  const sources = repos.filter(row => row.id === workspace.projectId && row.hostId === 'local')
  if (sources.length !== 1 || sources[0].kind !== 'git') return null
  const trees = inventory.trees.filter(row => {
    const identity = row.identity as { key?: unknown } | undefined
    return row.id === id || (typeof identity?.key === 'string' && 'identity:' + identity.key === id)
  })
  const tree = trees[0]
  if (trees.length !== 1 || tree.hostId !== 'local' || tree.repoId !== workspace.projectId ||
      tree.path !== workspace.path || typeof tree.id !== 'string' || !tree.id) return null
  const groups = inventory.projects.filter(row => Array.isArray(row.sourceRepoIds) && row.sourceRepoIds.includes(tree.repoId))
  if (groups.length !== 1 || groups[0].kind !== 'git' || typeof tree.projectId !== 'string' ||
      !tree.projectId || groups[0].id !== tree.projectId) return null
  const ref: TreeRef = { id: tree.id, projectId: tree.projectId, environment: 'local', hostId: 'local' }
  return { ref, branch: typeof tree.branch === 'string' ? tree.branch : '' }
}

export function identifyLocal(id: string, workspaces: Workspaces, repos: Repositories, inventory: Inventory) {
  return verifiedLocal(id, workspaces, repos, inventory)?.ref ?? null
}

/** A unique name can only propose a new pair. It never replaces a saved ID. */
export function resolveProject(input: {
  projectId: string; projects: ProjectRef[]; groups: Inventory['projects']; links: ProjectLink[]; complete: boolean
}): ProjectMatch {
  const { projectId: orcaId, projects, groups, links } = input
  const linked = links.filter(link => link.orcaId === orcaId)
  if (linked.length > 1) return { kind: 'ambiguous' }
  if (linked.length) {
    const { kaneoId } = linked[0]
    const entries = projects.filter(row => row.id === kaneoId)
    if (entries.length > 1 || links.some(link => link.kaneoId === kaneoId && link.orcaId !== orcaId)) {
      return { kind: 'ambiguous' }
    }
    return entries.length ? { kind: 'confirmed', kaneoId, orcaId } : { kind: 'none' }
  }
  if (!input.complete) return { kind: 'none' }
  const name = groups.find(group => group.id === orcaId)?.displayName
  if (typeof name !== 'string' || !name.trim()) return { kind: 'none' }
  const targets = projects.filter(project => project.name === name)
  if (!targets.length) return { kind: 'none' }
  if (targets.length !== 1 || groups.filter(group => group.displayName === name).length !== 1) return { kind: 'ambiguous' }
  const kaneoId = targets[0].id
  if (projects.filter(row => row.id === kaneoId).length !== 1) return { kind: 'ambiguous' }
  return links.some(row => row.kaneoId === kaneoId) ? { kind: 'none' } : { kind: 'proposal', kaneoId, orcaId }
}

/** Track changes synchronously so even A → B → A invalidates the first A. */
export function createFocus(orca: OrcaWorkerApi, inventory: typeof localInventory, changed?: () => void) {
  let epoch = 0
  let last: string | null | undefined
  let verified: string | null | undefined
  let selectionEpoch = 0
  let pending = new AbortController()

  /** A delayed event can invalidate a request, but only a live read can end manual selection. */
  function confirm(id: string | null) {
    if (verified !== undefined && verified !== id) {
      // A second panel can discover the move before the corresponding event.
      if (last !== id) invalidate(id)
      selectionEpoch++
    }
    verified = last = id
  }

  function invalidate(id: string | null) {
    last = id
    pending.abort()
    pending = new AbortController()
    epoch++
    orca.panels.post('workflow.changed', { focusEpoch: epoch })
    changed?.()
  }

  const supported = orca.grantedCapabilities?.includes('workspace:read') &&
    ['workspace.readContext', 'workspace.list', 'project.list'].every(method => orca.host?.has?.(method))
  if (supported) orca.events.on('workspace.changed', async ({ context }) => {
    const id = context?.workspaceId ?? null
    if (last === id) return
    invalidate(id)
    const { signal } = pending
    try {
      const current = await orca.host.call('workspace.readContext', undefined, { signal })
      if (!signal.aborted) confirm(current?.workspaceId ?? null)
    } catch {
      // The next panel read will retry the live check. An event alone cannot establish identity.
    }
  })

  /** Treat the event as an invalidation and always verify the live selection. */
  async function read(request: AbortSignal) {
    let signal = AbortSignal.any([request, pending.signal])
    const empty = () => ({ tree: null, branch: '', groups: [], focusEpoch: epoch, complete: false })
    if (!supported) return empty()
    const context = () => orca.host.call('workspace.readContext', undefined, { signal })
    try {
      const id = (await context())?.workspaceId ?? null
      signal.throwIfAborted()
      confirm(id)
      // Only the read that discovered the move can continue in the new generation.
      if (signal.aborted) signal = AbortSignal.any([request, pending.signal])
      signal.throwIfAborted()
      if (!id) return empty()
      const [workspaces, repos, cli] = await Promise.all([
        orca.host.call('workspace.list', undefined, { signal }),
        orca.host.call('project.list', undefined, { signal }),
        inventory(),
      ])
      signal.throwIfAborted()
      const current = (await context())?.workspaceId ?? null
      signal.throwIfAborted()
      if (current !== id) {
        invalidate(current)
        confirm(current)
      }
      signal.throwIfAborted()
      if (workspaces.truncated || repos.truncated) return empty()
      const match = verifiedLocal(id, workspaces.workspaces, repos.projects, cli)
      return { tree: match?.ref ?? null, branch: match?.branch ?? '', groups: cli.projects, focusEpoch: epoch, complete: !!match }
    } catch {
      signal.throwIfAborted()
      return empty()
    }
  }

  return { read, signal: () => pending.signal, epoch: () => epoch, selectionEpoch: () => selectionEpoch }
}
