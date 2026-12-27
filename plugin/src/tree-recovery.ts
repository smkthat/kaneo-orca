/** Record only the identity needed to recover an interrupted worktree link, never CLI arguments. */
import { randomUUID } from 'node:crypto'
import type { TaskSelection, TreeRef } from './protocol.ts'
import type { Storage } from './tree-store.ts'
import { revision } from './workflow-preferences.ts'

const prefix = (account: string) => 'pending-link-' + account + '-'
const taskId = (task: TaskSelection) => revision(task.projectId, task.taskId)
const targetId = (tree: Omit<TreeRef, 'id'>) => revision(tree.environment, tree.hostId, tree.projectId)
const unknown = '0'.repeat(64)

/** Reserve space before the first side effect. Replace the fixed-width placeholder after the receipt. */
export function creationJournal(storage: Storage) {
  const active = new Set<string>()

  async function begin(account: string, task: TaskSelection, target: Omit<TreeRef, 'id'>) {
    const key = prefix(account) + randomUUID()
    const value = { task: taskId(task), target: targetId(target), tree: unknown }
    try {
      await storage.set(key, value)
    } catch {
      throw new Error('Не удалось сохранить данные для восстановления связи. Создание не запускалось.')
    }
    active.add(key)
    return {
      async commit() {
        active.delete(key)
        await storage.delete(key).catch(() => undefined)
      },
      async interrupted(id?: string) {
        if (id) await storage.set(key, { ...value, tree: id }).catch(() => undefined)
        active.delete(key)
      },
    }
  }

  /** A verified manual confirmation can resolve one matching outstanding receipt. */
  async function matching(account: string, task?: TaskSelection, tree?: TreeRef, recovery = false) {
    const keys = (await storage.keys()).filter(key => key.startsWith(prefix(account)))
    let fallback = ''
    for (const key of keys) {
      if (recovery && active.has(key)) continue
      const value = await storage.get(key)
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      if (task && value.task !== taskId(task)) continue
      if (tree && value.target !== targetId(tree)) continue
      if (tree && value.tree === unknown) fallback = key
      else if (!tree || value.tree === tree.id) return key
    }
    return fallback
  }

  async function recover(account: string, task: TaskSelection, tree: TreeRef) {
    const key = await matching(account, task, tree, true)
    if (key) await storage.delete(key)
  }
  return { begin, matching, recover }
}
