import { assert, test } from 'orca/testing'
import { createTaskReader } from './task-reader.ts'

const ctx = {
  apiUrl: 'https://api.invalid', webUrl: 'https://web.invalid', apiKey: 'fixture-only',
  connectionId: 'first', userId: 'me',
}
const project = { id: 'p', slug: 'APP', workspaceId: 'w', workspaceName: 'Demo', name: 'Project' }
const task = {
  id: 't', projectId: 'p', title: 'Review', number: 1, status: 'qa', priority: 'high', assigneeId: 'me',
}
const signal = new AbortController().signal

/** Return a synthetic API page with a project-specific status and avatar. */
function page(id = project.id, name = 'Review') {
  const row = { ...task, projectId: id, assigneeImage: '/api/user/avatar/' + id }
  return {
    data: { id, columns: [{ slug: 'qa', name, tasks: [row] }], plannedTasks: [], archivedTasks: [] },
    pagination: { page: 1, totalPages: 1 },
  }
}

/** Replace only the HTTP boundary and always restore it after the test. */
async function withApi(fetch: typeof globalThis.fetch, run: () => Promise<void>) {
  const original = globalThis.fetch
  globalThis.fetch = fetch
  try { await run() } finally { globalThis.fetch = original }
}

test('reads a board without panel cursors', async () => {
  const reader = createTaskReader()
  const calls: number[] = []
  await withApi(async (input, init) => {
    const url = new URL(String(input))
    assert.equal(init?.method, 'GET')
    assert.equal(url.pathname, '/api/task/tasks/p')
    const index = Number(url.searchParams.get('page'))
    calls.push(index)
    const tasks = Array.from({ length: 100 }, (_, i) => {
      const number = (index - 1) * 100 + i + 1
      return { ...task, id: String(number), number, title: 'Я'.repeat(1000) }
    })
    const archivedTasks = index === 5 ? [{ ...tasks.pop()!, status: 'archived' }] : []
    const plannedTasks = index === 5 ? [{ ...tasks.pop()!, status: 'planned' }] : []
    return Response.json({
      data: { id: 'p', columns: [{ slug: 'qa', name: 'Review', tasks }], plannedTasks, archivedTasks, includeSubtasks: false },
      pagination: { page: index, totalPages: 5 },
    })
  }, async () => {
    const board = await reader.list(ctx, project, signal)
    assert.equal(board.tasks.length, 500)
    assert.ok(!('cursor' in board))
    assert.equal(board.includeSubtasks, false)
    assert.equal(board.columns.length, 1)
    assert.deepEqual(board.tasks.slice(-2).map(row => [row.key, row.bucket]), [['APP-499', 'backlog'], ['APP-500', 'backlog']])
    assert.deepEqual(calls, [1, 2, 3, 4, 5])
  })
})

test('returns a superseded board to its reader without replacing shared status hints', async () => {
  const reader = createTaskReader()
  let name = 'Current'
  await withApi(async () => Response.json(page('p', name)), async () => {
    await reader.list(ctx, project, signal)
    name = 'Earlier'
    const stale = await reader.list(ctx, project, signal, () => false)
    assert.equal(stale.columns[0].name, 'Earlier')
    assert.equal(reader.statusNames(ctx, project).get('qa'), 'Current')
  })
})

test('isolates status and avatar hints by connection, project and current assignee', async () => {
  const reader = createTaskReader()
  const other = { ...project, id: 'q' }
  const next = { ...ctx, connectionId: 'second' }
  let assigneeId = 'me'
  await withApi(async input => {
    const path = new URL(String(input)).pathname
    if (path === '/api/task/tasks/p') return Response.json(page())
    if (path === '/api/task/tasks/q') return Response.json(page('q', 'Queue'))
    if (path === '/api/task/t') return Response.json({ ...task, assigneeId })
    return Response.json([])
  }, async () => {
    await reader.list(ctx, project, signal)
    await reader.list(ctx, other, signal)
    assert.equal(reader.statusNames(ctx, other).get('qa'), 'Queue')
    const card = await reader.get(ctx, project, 't', signal)
    assert.equal(card.statusName, 'Review')
    assert.equal(card.assigneeImage, 'https://api.invalid/api/user/avatar/p')
    const fresh = await reader.get(next, project, 't', signal)
    assert.equal(fresh.statusName, 'qa')
    assert.equal(fresh.assigneeImage, undefined)
    assigneeId = 'someone-else'
    assert.equal((await reader.get(ctx, project, 't', signal)).assigneeImage, undefined)
    reader.clear()
    assert.equal(reader.statusNames(ctx, project).size, 0)
    assert.equal(reader.statusNames(ctx, other).size, 0)
  })
})

test('keeps historical status names across board refreshes and prefers renamed columns', async () => {
  const reader = createTaskReader()
  let first = true
  await withApi(async () => {
    const board = page('p', first ? 'Review' : 'Renamed')
    return Response.json({
      ...board,
      data: { ...board.data, plannedTasks: first ? [{ ...task, id: 'later', status: 'planned' }] : [] },
    })
  }, async () => {
    await reader.list(ctx, project, signal)
    const original = reader.statusNames(ctx, project)
    first = false
    await reader.list(ctx, project, signal)
    const current = reader.statusNames(ctx, project)
    assert.equal(current.get('planned'), 'Запланировано')
    assert.equal(current.get('qa'), 'Renamed')
    assert.equal(original.get('qa'), 'Review')
  })
})

test('rejects late board and detail responses after cancellation or clear', async () => {
  const reader = createTaskReader()
  for (const reset of [true, false]) {
    const abort = new AbortController()
    let resume!: () => void
    const pending = new Promise<void>(resolve => { resume = resolve })
    await withApi(async input => {
      await pending
      return Response.json(String(input).includes('/tasks/') ? page() : task)
    }, async () => {
      const board = reader.list(ctx, project, abort.signal)
      const detail = reader.get(ctx, project, 't', abort.signal)
      if (reset) reader.clear()
      else abort.abort()
      resume()
      await Promise.all([assert.rejects(board, /abort/i), assert.rejects(detail, /abort/i)])
      assert.equal(reader.statusNames(ctx, project).size, 0)
    })
  }
})
