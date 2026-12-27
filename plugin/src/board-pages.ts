import { randomUUID } from 'node:crypto'
import type { PluginRequestOutput } from 'orca'
import type { LinkedWork, NavigationTarget, TreeLink } from './protocol.ts'

type Board = PluginRequestOutput<'tasks'>
type Relations = PluginRequestOutput<'taskRelations'>

// Оставляем запас до лимита Orca в 1 МиБ. В 128 байт входят поля ответа, скобки и UUID.
const rowsBudget = 768 * 1024 - 128
const maxPages = 16
const maxPending = 2
const cursorLifetime = 60_000

function partition<T>(empty: () => T, budget = rowsBudget) {
  let page = empty()
  const pages = [page]
  let size = 0

  function add<R>(rows: R[], select: (part: T) => R[]) {
    for (const row of rows) {
      const bytes = Buffer.byteLength(JSON.stringify(row)) + 1
      if (bytes > budget) throw new Error('Одна строка доски Kaneo слишком велика для передачи в Orca.')
      if (size + bytes > budget) {
        if (pages.length >= maxPages) throw new Error('Доска Kaneo слишком велика для передачи в Orca.')
        page = empty()
        pages.push(page)
        size = 0
      }
      select(page).push(row)
      size += bytes
    }
  }
  return { pages, add }
}

function reader<T extends { cursor?: string }>(split: (value: T) => T[]) {
  const pending = new Map<string, { scope: string; pages: T[]; timer: ReturnType<typeof setTimeout> }>()

  function forget(cursor: string) {
    const entry = pending.get(cursor)
    if (entry) clearTimeout(entry.timer)
    pending.delete(cursor)
  }

  function read(scope: string, value: T | string): T {
    let pages: T[]
    if (typeof value === 'string') {
      const entry = pending.get(value)
      if (!entry || entry.scope !== scope) throw new Error('Страница доски недоступна. Обновите список задач.')
      forget(value)
      pages = entry.pages
    } else {
      pages = split(value)
    }
    const page = pages.shift()!
    if (!pages.length) return page

    if (pending.size >= maxPending) forget(pending.keys().next().value!)
    const cursor = randomUUID()
    const timer = setTimeout(() => forget(cursor), cursorLifetime)
    timer.unref?.()
    pending.set(cursor, { scope, pages, timer })
    return { ...page, cursor }
  }

  function clear() {
    for (const cursor of pending.keys()) forget(cursor)
  }
  return { read, clear }
}

export function createBoardPages() {
  const tasks = reader<Board>(board => {
    const { pages, add } = partition<Board>(() => ({ tasks: [], columns: [], includeSubtasks: board.includeSubtasks }))
    add(board.columns, page => page.columns)
    add(board.tasks, page => page.tasks)
    return pages
  })
  const relations = reader<Relations>(source => {
    const { pages, add } = partition<Relations>(() => ({ relations: [] }))
    add(source.relations, page => page.relations)
    return pages
  })
  const navigation = reader<NavigationTarget>(source => {
    const empty = () => ({ ...source, entries: [] })
    const budget = rowsBudget - Buffer.byteLength(JSON.stringify(empty())) - 1024
    if (budget <= 0) throw new Error('Слишком большой ответ для панели Orca.')
    const { pages, add } = partition<NavigationTarget>(empty, budget)
    add(source.mode === 'card' ? source.entries.filter(row => row.primary) : source.entries, page => page.entries)
    return pages
  })
  const work = reader<LinkedWork>(source => {
    const budget = rowsBudget - 4096
    const { pages, add } = partition<LinkedWork>(() => ({ ...source, trees: [] }), budget)
    // Split a large successor list as consecutive fragments of the same edge.
    function append(row: TreeLink) {
      if (row.replacements.length > 1 && Buffer.byteLength(JSON.stringify(row)) + 1 > budget) {
        const half = Math.floor(row.replacements.length / 2)
        append({ ...row, replacements: row.replacements.slice(0, half) })
        append({ ...row, replacements: row.replacements.slice(half) })
      } else add([row], page => page.trees)
    }
    for (const tree of source.trees) append(tree)
    return pages
  })
  return {
    navigation: navigation.read,
    linkedWork: work.read,
    tasks: tasks.read,
    taskRelations: relations.read,
    clear() {
      tasks.clear()
      relations.clear()
      navigation.clear()
      work.clear()
    },
  }
}
