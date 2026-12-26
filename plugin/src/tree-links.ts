import { createHash } from 'node:crypto'
import { displayBranch } from './git-ref.ts'
import type { OrcaWorkerApi } from 'orca/worker'
import type { LinkedTree } from './protocol.ts'
import type * as hostCli from './chat.ts'

type SavedTree = Omit<LinkedTree, 'status'>
type Storage = OrcaWorkerApi['storage']

export function treeKey(account: string, projectId: string, taskId: string) {
  return 'trees-' + createHash('sha256').update(JSON.stringify([account, projectId, taskId])).digest('hex')
}

async function savedTrees(storage: Storage, key: string): Promise<SavedTree[]> {
  const values = await storage.get(key)
  if (!Array.isArray(values)) return []
  return values.slice(0, 10).flatMap(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return []
    const { id, environment, branch } = value
    return typeof id === 'string' && id && typeof environment === 'string' && environment && typeof branch === 'string'
      ? [{ id, environment, branch }] : []
  })
}

export async function rememberTree(storage: Storage, key: string, tree: SavedTree) {
  const previous = await savedTrees(storage, key)
  const rest = previous.filter(row => row.environment !== tree.environment || row.id !== tree.id)
  await storage.set(key, [tree, ...rest.slice(0, 9)])
}

export async function linkedTrees(storage: Storage, key: string, cli: typeof hostCli): Promise<LinkedTree[]> {
  const { listKnownWorktrees, listWorktreeEnvironments } = cli
  const saved = await savedTrees(storage, key)
  const environments = new Set(saved.map(tree => tree.environment))
  // Проверяем только известные окружения, по одному запросу на окружение.
  const allowed = new Set(['local'])
  if (saved.some(tree => tree.environment !== 'local')) {
    for (const row of await listWorktreeEnvironments().catch(() => [])) allowed.add(row.id)
  }
  const snapshots = new Map<string, Awaited<ReturnType<typeof listKnownWorktrees>>>()
  await Promise.all([...environments].filter(id => allowed.has(id)).map(async id => {
    const snapshot = await listKnownWorktrees(id).catch(() => null)
    if (snapshot) snapshots.set(id, snapshot)
  }))
  return saved.map(tree => {
    const snapshot = snapshots.get(tree.environment)
    const current = snapshot?.trees.find(row => row.id === tree.id)
    return {
      ...tree,
      branch: displayBranch(current?.branch || tree.branch),
      status: current ? 'available' : !snapshot || snapshot.truncated ? 'unknown' : 'missing',
    }
  })
}
