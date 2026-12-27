/** Reconcile per-task 0.3.0 records with one account-wide index keyed by exact tree identity. */
import { revision } from './workflow-preferences.ts'
import { currentIndex, rootKey, type TreeGroup, type TreeIndex } from './tree-store.ts'
export { loadIndex, saveIndex } from './tree-store.ts'
import { displayBranch } from './git-ref.ts'
import type { Storage } from './tree-store.ts'
import type { LinkedTree, TaskSelection, TreeLink, TreeRef } from './protocol.ts'

type SavedTree = Omit<LinkedTree, 'status'>

export function treeKey(account: string, projectId: string, taskId: string) {
  return 'trees-' + revision(account, projectId, taskId)
}

async function savedTrees(storage: Storage, key: string) {
  const values = await storage.get(key)
  const records: SavedTree[] = []
  if (Array.isArray(values)) {
    for (const value of values) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const { id, environment, branch } = value
      if (typeof id === 'string' && id && typeof environment === 'string' && environment && typeof branch === 'string') {
        records.push({ id, environment, branch })
      }
    }
  }
  return { records, valid: Array.isArray(values) && values.length === records.length }
}

export type Inventory = {
  trees: { id: string; branch: string; projectId?: string; hostId?: string }[]
  truncated: boolean
}
type InventoryReader = (environment: string) => Promise<Inventory>
// Index a single immutable CLI response once, including all host collisions.
const catalogs = new WeakMap<Inventory, Map<string, Inventory['trees']>>()
function candidates(catalog: Inventory, id: string) {
  let index = catalogs.get(catalog)
  if (!index) {
    index = new Map()
    for (const row of catalog.trees) {
      const key = revision(row.id)
      const list = index.get(key) ?? []
      list.push(row)
      index.set(key, list)
    }
    catalogs.set(catalog, index)
  }
  return index.get(id) ?? []
}

const sameTask = (a: TaskSelection | null, b: TaskSelection) =>
  a?.projectId === b.projectId && a.taskId === b.taskId
const groupKey = (tree: TreeRef) => revision(tree.environment, tree.hostId, tree.projectId, tree.id)
const taskKey = (task: TaskSelection) => revision(task.projectId, task.taskId)
const marker = (environment: string, id: string, task: TaskSelection) =>
  revision(environment, id, task.projectId, task.taskId)
const edgeKey = (key: string, task: TaskSelection) => revision(key, task.projectId, task.taskId)
const pendingKey = (source: string) => revision('pending', source)
const selection = ({ projectId, taskId }: TaskSelection) => ({ projectId, taskId })

/** Stored IDs match the opaque IDs of workspaceContext. Paths never cross the panel bridge. */
export function treeIdentity(environment: string, row: Inventory['trees'][number]): TreeRef | null {
  if (!row.id || !row.projectId || !row.hostId) return null
  return { environment, hostId: row.hostId, projectId: row.projectId, id: revision(row.id) }
}

export function sameTree(a: TreeRef, b: TreeRef) {
  return a.id === b.id && a.projectId === b.projectId && a.hostId === b.hostId && a.environment === b.environment
}

export function savedTaskKey(data: TreeIndex, task: TaskSelection) {
  return data.labels[taskKey(task)] || task.taskId
}

export function labelTask(data: TreeIndex, task: TaskSelection, label: string) {
  data.labels[taskKey(task)] = label
}

/** A partial list, a duplicate ID or a row without an owner never proves absence. */
export function availability(tree: TreeRef, branch: string, snapshot: Inventory | null) {
  const rows = snapshot ? candidates(snapshot, tree.id) : []
  const matches = rows.filter(row => {
    const identity = treeIdentity(tree.environment, row)
    return identity && sameTree(identity, tree)
  })
  const unknown = !snapshot || snapshot.truncated || matches.length > 1 || rows.some(row => !row.hostId || !row.projectId)
  const status: LinkedTree['status'] = unknown ? 'unknown' : matches.length ? 'available' : 'missing'
  return { branch: displayBranch(matches.length === 1 && matches[0].branch || branch), status }
}

function insert(data: TreeIndex, task: TaskSelection, tree: TreeRef | null, environment: string,
  opaqueId: string, branch: string, origin: 'legacy' | 'manual' | 'created') {
  const legacy = origin === 'legacy'
  const source = marker(environment, opaqueId, task)
  const pending = pendingKey(source)
  const key = tree ? groupKey(tree) : pending
  if (tree && (legacy || (origin === 'manual' && data.groups[pending]))) {
    // A changed legacy branch invalidates prior coverage, but can never identify a host.
    const original = legacy ? branch : data.groups[pending].branch
    data.origins[revision(source, original)] = key
    delete data.groups[pending]
    if (legacy && data.removed[edgeKey(key, task)]) return
  }
  if (!legacy) delete data.removed[edgeKey(key, task)]
  const group: TreeGroup = data.groups[key] ??= {
    tree, environment, opaqueId, branch, tasks: [], primary: null, chosen: false,
  }
  if (group.tasks.some(t => sameTask(t, task))) return
  group.tasks.push(selection(task))
  if (!tree) return
  if (group.tasks.length === 1) group.primary = selection(task)
  else if (legacy && !group.chosen) group.primary = null
  if (!legacy && group.primary) group.chosen = true
}

/** Explicit additions preserve an existing primary. A legacy conflict needs a separate choice. */
export function attach(data: TreeIndex, task: TaskSelection, tree: TreeRef, branch: string,
  origin: 'manual' | 'created' = 'manual') {
  insert(data, task, tree, tree.environment, tree.id, branch, origin)
}

function locate(data: TreeIndex, task: TaskSelection, id: string) {
  for (const [key, group] of Object.entries(data.groups)) {
    if (group.tasks.some(t => sameTask(t, task)) && edgeKey(key, task) === id) return { key, group }
  }
  throw new Error('Связь не найдена. Обновите список.')
}

export function promote(data: TreeIndex, task: TaskSelection, id: string) {
  const { group } = locate(data, task, id)
  if (!group.tree) throw new Error('Сначала подтвердите рабочее дерево.')
  group.primary = selection(task)
  group.chosen = true
}

/** Validate the successor before changing either the primary or the membership. */
export function detach(data: TreeIndex, task: TaskSelection, id: string, replacement?: TaskSelection) {
  const { key, group } = locate(data, task, id)
  const left = group.tasks.filter(t => !sameTask(t, task))
  const needsChoice = sameTask(group.primary, task) && left.length > 1
  const chosen = replacement && left.find(t => sameTask(t, replacement))
  if (needsChoice && !chosen) throw new Error('Выберите другую основную задачу.')
  data.removed[group.tree ? id : marker(group.environment, group.opaqueId, task)] = true
  let successor: TaskSelection | undefined
  if (!left.length) delete data.groups[key]
  else {
    group.tasks = left
    if (group.tree && (needsChoice || left.length === 1)) {
      const next = chosen || left[0]
      if (!sameTask(group.primary, next)) successor = next
      group.primary = next
      group.chosen = true
    }
  }
  return successor
}

export function reverseLinks(data: TreeIndex, tree: TreeRef) {
  const group = data.groups[groupKey(tree)]
  return { tasks: group?.tasks ?? [], primary: group?.primary ?? null }
}

export function findLinks(data: TreeIndex, task: TaskSelection): TreeLink[] {
  return Object.entries(data.groups).flatMap(([key, group]) => {
    if (!group.tasks.some(t => sameTask(t, task))) return []
    const primary = sameTask(group.primary, task)
    return [{
      id: edgeKey(key, task), environment: group.environment, branch: displayBranch(group.branch),
      tree: group.tree, primary, unresolved: !group.primary, status: 'unknown' as const,
      replacements: primary ? group.tasks.filter(t => !sameTask(t, task)).map(t => ({
        ...t, label: data.labels[taskKey(t)] || t.projectId + ' · ' + t.taskId,
      })) : [],
    }]
  })
}

/** A 0.3.0 write after rollback can change an existing key without adding a new one. */
export async function legacyCovered(storage: Storage, account: string, data: TreeIndex, source?: string) {
  return await legacyCoverage(storage, account, data, source) === 'complete'
}

/** An unclassified source may belong to another account. Never count it as a verified absence. */
export async function legacyCoverage(storage: Storage, account: string, data: TreeIndex, source?: string) {
  const keys = await storage.keys()
  if (!source && Object.values(data.groups).some(group => !group.tree)) return 'incomplete'
  const unknown = new Set(keys.filter(key => key.startsWith('trees-') && !Object.hasOwn(data.sources, key)))
  if (!source && unknown.size) {
    for (const root of keys.filter(key => /^links-v1-[a-f0-9]{64}$/.test(key))) {
      if (root === rootKey(account)) continue
      const owner = await storage.get(root)
      if (!owner || typeof owner !== 'object' || Array.isArray(owner) || !Array.isArray(owner.sources)) continue
      for (const key of owner.sources) if (typeof key === 'string') unknown.delete(key)
    }
  }
  for (const key of keys) {
    if (source ? source !== key : !Object.hasOwn(data.sources, key)) continue
    if (!data.sources[key]) return 'incomplete'
    const { records, valid } = await savedTrees(storage, key)
    if (!valid || revision(records) !== data.sources[key]) return 'incomplete'
  }
  if (!await currentIndex(storage, account, data)) return 'incomplete'
  return !source && unknown.size ? 'unknown' : 'complete'
}

/** Intersect hashed keys with the full board. No task or repository lookup per legacy row. */
export async function migrateBoard(storage: Storage, account: string, projectId: string,
  tasks: { id: string; key: string }[], data: TreeIndex, read: InventoryReader, signal?: AbortSignal) {
  const keys = new Set(await storage.keys())
  const inventories = new Map<string, Promise<Inventory | null>>()
  const linked = new Set<string>()
  const pending = new Map<string, TreeGroup[]>()
  for (const group of Object.values(data.groups)) {
    for (const t of group.tasks) {
      if (t.projectId !== projectId) continue
      linked.add(t.taskId)
      if (group.tree) continue
      const groupList = pending.get(t.taskId) ?? []
      groupList.push(group)
      pending.set(t.taskId, groupList)
    }
  }
  let changed = false
  let complete = true
  for (const task of tasks) {
    signal?.throwIfAborted()
    const target = { projectId, taskId: task.id }
    if (linked.has(task.id) && data.labels[taskKey(target)] !== task.key) {
      labelTask(data, target, task.key)
      changed = true
    }
    const key = treeKey(account, projectId, task.id)
    const previous = pending.get(task.id) ?? []
    const present = keys.has(key)
    if (!present && !previous.length) continue
    const { records, valid } = present ? await savedTrees(storage, key) : { records: [], valid: true }
    const fingerprint = revision(records)
    if (!previous.length && valid && data.sources[key] === fingerprint) continue
    const entries = new Map<string, { environment: string; id: string; branch: string }>()
    // Pending entries may outlive the 0.3.0 ten-slot list or the key itself.
    for (const { environment, opaqueId: id, branch } of previous) {
      entries.set(marker(environment, id, target), { environment, id, branch })
    }
    for (const { environment, id: raw, branch } of records) {
      const id = revision(raw)
      entries.set(marker(environment, id, target), { environment, id, branch })
    }
    let resolved = valid
    for (const [source, { environment, id, branch }] of entries) {
      if (data.removed[source] || data.origins[revision(source, branch)]) continue
      if (!inventories.has(environment)) inventories.set(environment, read(environment).catch(() => null))
      const catalog = await inventories.get(environment)
      signal?.throwIfAborted()
      const matches = catalog && candidates(catalog, id)
      const tree = !catalog?.truncated && matches?.length === 1 ? treeIdentity(environment, matches[0]) : null
      if (!tree) {
        resolved = false
        const item = data.groups[pendingKey(source)]
        if (item) {
          if (item.branch !== branch) {
            item.branch = branch
            changed = true
          }
          continue
        }
      }
      changed = true
      insert(data, target, tree, environment, id, branch, 'legacy')
      labelTask(data, target, task.key)
    }
    if (!resolved) complete = false
    const coverage = resolved ? fingerprint : ''
    if (data.sources[key] !== coverage) {
      data.sources[key] = coverage
      changed = true
    }
  }
  return { changed, complete }
}
