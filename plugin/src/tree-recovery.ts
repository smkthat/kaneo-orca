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

  /** Unknown IDs make reads incomplete but never match an ordinary manual link. */
  async function matching(account: string, task?: TaskSelection, tree?: TreeRef, exact = false) {
    const keys = (await storage.keys()).filter(key => key.startsWith(prefix(account)))
    for (const key of keys) {
      if (exact && active.has(key)) continue
      const value = await storage.get(key)
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      if (task && value.task !== taskId(task)) continue
      if (tree && value.target !== targetId(tree)) continue
      if (tree && value.tree !== tree.id && (exact || value.tree !== unknown)) continue
      // Even a known tree can be remote or gone. Allow explicit review of just this completed attempt.
      return { key, unknown: value.tree === unknown, checkId: active.has(key) ? undefined : revision(key, value.tree) }
    }
  }

  async function recover(account: string, task: TaskSelection, tree: TreeRef) {
    const receipt = await matching(account, task, tree, true)
    if (receipt) await storage.delete(receipt.key)
  }

  /** Only an explicit acknowledgement of the current receipt may dismiss an unresolved creation. */
  async function confirm(account: string, task: TaskSelection, checkId: string) {
    const receipt = await matching(account, task)
    if (!receipt?.checkId || checkId !== receipt.checkId) throw new Error('Проверка устарела. Обновите список.')
    await storage.delete(receipt.key)
  }
  return { begin, matching, recover, confirm }
}
