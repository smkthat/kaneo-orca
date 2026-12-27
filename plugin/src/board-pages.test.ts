import { assert, test } from 'orca/testing'
import { createBoardPages } from './board-pages.ts'
import type { TaskColumn, TaskRelation, TaskRow } from './protocol.ts'

function task(id: number, title: string): TaskRow {
  return {
    id: String(id), key: 'PR-' + id, title, status: 'qa', statusName: 'Проверка', priority: 'high',
    assignee: 'Ирина', mine: true, labels: [],
  }
}

function largeBoard() {
  return {
    tasks: [task(1, 'я'.repeat(210_000)), task(2, 'я'.repeat(210_000))],
    columns: [],
    includeSubtasks: true,
  }
}

function checkSize(page: unknown) {
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 768 * 1024)
}

test('передаёт 500 задач и колонки без потерь и повторов с учётом UTF-8 и экранирования JSON', () => {
  const pages = createBoardPages()
  const title = 'Задача 🪸\n"'.repeat(250)
  const tasks = Array.from({ length: 500 }, (_, id) => task(id, title))
  const columns = [0, 1, 2].map(position => ({
    id: 'column-' + position, position, name: 'Ш'.repeat(220_000), icon: null, isFinal: false,
  }))
  const receivedTasks: TaskRow[] = []
  const receivedColumns: TaskColumn[] = []
  const cursors = new Set<string>()
  let page = pages.tasks('scope', { tasks, columns, includeSubtasks: false })
  for (;;) {
    checkSize(page)
    assert.equal(page.includeSubtasks, false)
    receivedTasks.push(...page.tasks)
    receivedColumns.push(...page.columns)
    if (!page.cursor) break
    assert.match(page.cursor, /^[\da-f-]{36}$/)
    assert.ok(!cursors.has(page.cursor))
    cursors.add(page.cursor)
    page = pages.tasks('scope', page.cursor)
  }
  assert.ok(cursors.size >= 3)
  assert.deepEqual(receivedTasks, tasks)
  assert.deepEqual(receivedColumns, columns)
  assert.deepEqual(pages.tasks('scope', { tasks: [], columns: [], includeSubtasks: true }),
    { tasks: [], columns: [], includeSubtasks: true })
})

test('курсор действует один раз только для своего проекта, подключения и вида данных', () => {
  const pages = createBoardPages()
  const scope = 'account/project'
  const board = largeBoard()
  const cursor = pages.tasks(scope, board).cursor
  assert.ok(cursor)
  assert.throws(() => pages.tasks('other/project', cursor), /недоступна/)
  assert.throws(() => pages.tasks('account/other', cursor), /недоступна/)
  assert.throws(() => pages.taskRelations(scope, cursor), /недоступна/)
  const last = pages.tasks(scope, cursor)
  assert.deepEqual(last.tasks, board.tasks.slice(1))
  assert.equal(last.cursor, undefined)
  assert.throws(() => pages.tasks(scope, cursor), /недоступна/)
})

test('сохраняет порядок связей и сбрасывает обе очереди при смене подключения', () => {
  const pages = createBoardPages()
  const relations: TaskRelation[] = Array.from({ length: 10_000 }, (_, i) => ({
    sourceTaskId: 'source-task-' + i, targetTaskId: 'target-task-' + i, relationType: 'subtask',
  }))
  const first = pages.taskRelations('scope', { relations })
  checkSize(first)
  assert.ok(first.cursor)
  const last = pages.taskRelations('scope', first.cursor)
  checkSize(last)
  assert.deepEqual([...first.relations, ...last.relations], relations)
  const next = pages.taskRelations('scope', { relations }).cursor
  const board = pages.tasks('scope', largeBoard()).cursor
  assert.ok(next && board)
  pages.clear()
  assert.throws(() => pages.taskRelations('scope', next), /недоступна/)
  assert.throws(() => pages.tasks('scope', board), /недоступна/)
})

test('ограничивает очередь брошенных досок и явно отклоняет слишком большую строку или выдачу', () => {
  const pages = createBoardPages()
  const board = largeBoard()
  const oldest = pages.tasks('scope', board).cursor
  const second = pages.tasks('scope', board).cursor
  const newest = pages.tasks('scope', board).cursor
  assert.ok(oldest && second && newest)
  assert.throws(() => pages.tasks('scope', oldest), /недоступна/)
  assert.equal(pages.tasks('scope', second).tasks.length, 1)
  assert.equal(pages.tasks('scope', newest).tasks.length, 1)
  assert.throws(() => pages.tasks('scope', { ...board, tasks: [task(1, 'Я'.repeat(400_000))] }), /строка доски/)
  assert.throws(() => pages.tasks('scope', { ...board, tasks: Array(17).fill(board.tasks[0]) }), /Доска Kaneo слишком велика/)
})

test('pages 2500 worktrees and oversized primary candidate lists under the bridge budget', () => {
  const pages = createBoardPages()
  const trees = Array.from({ length: 2500 }, (_, i) => ({
    id: 'opaque-' + i, environment: 'local', branch: 'feature/' + 'ж'.repeat(240), primary: true,
    unresolved: false, status: 'available' as const, tree: null,
    replacements: i === 5 ? Array.from({ length: 10000 }, (_, j) => ({
      projectId: 'q', taskId: 'u' + j, label: 'long-label-' + 'a'.repeat(72),
    })) : [],
  }))
  const work = { trees, complete: false, layout: 'rows' as const, warning: 'partial', revision: 'r' }
  let page = pages.linkedWork('one', work)
  const ids = new Set<string>()
  let count = 0
  assert.ok(page.cursor)
  assert.throws(() => pages.linkedWork('other', page.cursor!))
  for (;;) {
    checkSize(page)
    assert.equal(page.revision, 'r')
    for (const link of page.trees) {
      ids.add(link.id)
      count += link.replacements.length
    }
    if (!page.cursor) break
    page = pages.linkedWork('one', page.cursor)
  }
  assert.equal(ids.size, trees.length)
  assert.equal(count, 10000)
})

test('page a large navigation list by receiver and keep only the primary for a direct card', () => {
  const pages = createBoardPages()
  const entries = Array.from({ length: 10_001 }, (_, index) => ({
    taskId: 'task-' + index, projectId: 'project', primary: index === 0, key: 'APP-' + index, title: 'Review',
  }))
  const target = {
    connectionId: 'c', focus: 'focus', revision: 'r', projectId: 'project', branch: 'main', entries,
    tree: { hostId: 'local', id: 'opaque', environment: 'local', projectId: 'group' },
  }
  const card = pages.navigation('a', { ...target, mode: 'card' })
  checkSize(card)
  assert.deepEqual(card.entries, [entries[0]])
  let part = pages.navigation('a', { ...target, mode: 'list' })
  const all = [...part.entries]
  checkSize(part)
  assert.ok(part.cursor)
  while (part.cursor) {
    const cursor = part.cursor
    assert.throws(() => pages.navigation('b', cursor))
    part = pages.navigation('a', cursor)
    assert.throws(() => pages.navigation('a', cursor))
    checkSize(part)
    all.push(...part.entries)
  }
  assert.deepEqual(all, entries)
})
