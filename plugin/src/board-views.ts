import { randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { defaultQuery } from './board-query.ts'
import type { BoardChange, BoardViews, WorkflowQuery } from './protocol.ts'
import { revision } from './workflow-preferences.ts'

const invalid = 'Не удалось прочитать параметры выборки.'
const id = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && !value.includes('\0')
const ids = (value: unknown, empty = false) => Array.isArray(value) && value.every(item => (empty && item === '') || id(item))

function checked(query: WorkflowQuery): WorkflowQuery {
  if (!query || typeof query.text !== 'string' || typeof query.mine !== 'boolean' ||
      !['tasks', 'backlog', 'all'].includes(query.scope) || !ids(query.statuses) || !ids(query.assigneeIds, true) ||
      !ids(query.priorities) || !ids(query.labelIds) || !['priority', 'dueDate', 'number'].includes(query.sort) ||
      !['any', 'overdue', 'today', 'tomorrow', 'next7days', 'none'].includes(query.due) ||
      !['all', 'pinned', 'recent', 'activeTree'].includes(query.quick)) throw new Error(invalid)
  const { text, mine, scope, statuses, assigneeIds, priorities, labelIds, sort, due, quick } = query
  return { text, mine, scope, statuses, assigneeIds, priorities, labelIds, sort, due, quick }
}

/** Bind even the initial empty revision to this connection and project. */
export async function readViews(storage: OrcaWorkerApi['storage'], account: string, connection: string, project: string) {
  const key = 'board-v1-' + revision(account, project)
  const saved = await storage.get(key) as BoardViews | null
  const board: BoardViews = saved ?? {
    revision: '', query: defaultQuery(), views: [], defaultId: '', pinned: [], recent: [],
  }
  if (typeof board.revision !== 'string' || typeof board.defaultId !== 'string' ||
      !ids(board.pinned) || !ids(board.recent) || !Array.isArray(board.views) ||
      board.views.some(view => !id(view?.id) || !id(view.name) || !checked(view.query))) throw new Error(invalid)
  const stamp = (value: BoardViews) => ({ ...value, revision: revision(connection, key, value.revision) })
  const current = stamp({ ...board, query: checked(board.query) })

  async function update(expected: string, change: BoardChange) {
    // Each successful visit appends to the latest history under the worker's connection lock.
    if (change?.kind !== 'visit' && expected !== current.revision) throw new Error('Выборки изменились. Проверьте актуальные данные.')
    const next = { ...board, revision: randomUUID() }
    switch (change?.kind) {
      case 'query':
        next.query = { ...checked(change.query), text: '' }
        break
      case 'favorite':
      case 'visit': {
        const { taskId } = change
        if (!id(taskId)) throw new Error('Не указана задача.')
        if (change.kind === 'visit') next.recent = [taskId, ...board.recent.filter(t => t !== taskId)].slice(0, 12)
        else {
          if (typeof change.pinned !== 'boolean') throw new Error(invalid)
          if (change.pinned === board.pinned.includes(taskId)) return current
          next.pinned = change.pinned ? [...board.pinned, taskId] : board.pinned.filter(t => t !== taskId)
        }
        break
      }
      case 'create':
      case 'rename': {
        if (!id(change.name)) throw new Error('Укажите название выборки.')
        const name = change.name.trim()
        if (board.views.some(v => v.name === name && (change.kind === 'create' || v.id !== change.id))) {
          throw new Error('Выборка с таким названием уже есть.')
        }
        if (change.kind === 'create') {
          next.views = [...board.views, { id: randomUUID(), name, query: checked(change.query) }]
        } else {
          if (!board.views.some(v => v.id === change.id)) throw new Error(invalid)
          next.views = board.views.map(v => v.id === change.id ? { ...v, name } : v)
        }
        break
      }
      case 'default':
        if (change.id !== '' && !board.views.some(v => v.id === change.id)) throw new Error(invalid)
        next.defaultId = change.id
        break
      case 'delete':
        next.views = board.views.filter(v => v.id !== change.id)
        if (next.views.length === board.views.length) throw new Error(invalid)
        if (board.defaultId === change.id) next.defaultId = ''
        break
      default: throw new Error(invalid)
    }
    await storage.set(key, next)
    return stamp(next)
  }
  return { current, update }
}
