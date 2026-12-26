import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { PluginRequestInput } from 'orca'
import type { TaskRow } from './protocol.ts'
import * as hostCli from './chat.ts'
import { registerHandlers } from './worker.ts'

const config = { apiUrl: 'https://api.invalid', webUrl: 'https://demo.invalid', apiKey: 'fixture-key' }
const selection = { projectId: 'p', taskId: 't' }
const context = {
  ...selection, orcaProjectId: 'repo', expectedKey: 'APP-1', excerpt: '',
  expectedUrl: config.webUrl + '/dashboard/workspace/w/project/p/task/t',
}
const chat = { ...context, instruction: 'Проверь', chatId: 'chat' }
const tree: PluginRequestInput<'createWorktree'> = {
  ...context, environment: 'local', setupId: 'ready', name: 'Задача', branch: 'task/app-1', base: '',
  parent: '', note: '', setup: 'skip', source: '', agent: '', surface: '', model: '', effort: '',
  prompt: '', includeTask: false, activate: true,
}
const expected = 'Kaneo APP-1\n' + context.expectedUrl
const target = { id: 'ready', projectId: 'repo', label: 'Repo', repoId: 'repo', hostId: 'local', hostLabel: 'Хост' }

const boardTask = {
  id: 't', projectId: 'p', number: 1, title: 'Board title', status: 'peer-review', priority: 'high',
  userId: 'demo', assigneeName: 'Demo', assigneeImage: '/api/user/avatar/demo',
  dueDate: '2026-01-15T12:00:00.000Z', isSubtask: true, subtaskCounts: { completed: 1, total: 3 },
}
const boardLabels = [
  { id: 'backend', name: 'Backend', color: '#123456' },
  { id: 'Needs review', name: 'Needs review', color: '' },
]
const boardRow: TaskRow = {
  id: 't', key: 'APP-1', title: 'Board title', status: 'peer-review', statusName: 'Peer review',
  priority: 'high', assignee: 'Demo', mine: true, labels: ['Backend', 'Needs review'],
  isSubtask: true, bucket: 'tasks', assigned: true, labelDetails: boardLabels,
  dueDate: boardTask.dueDate, subtaskCounts: { completed: 1, total: 3 },
  assigneeImage: 'https://api.invalid/api/user/avatar/demo',
}
const boardColumns = [
  { id: 'peer-review', name: 'Peer review', icon: 'eye', isFinal: false, position: 0 },
  { id: 'accepted', name: 'Accepted', icon: null, isFinal: true, position: 1 },
]

async function readFixture() {
  const worker = await mountWorker({ default: orca => registerHandlers(orca, hostCli) }, { host: mockHost() })
  const original = globalThis.fetch
  const routes: string[] = []
  const state = { status: 'peer-review', labelsUnavailable: false, taskDenied: false, boardDenied: false }
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method, 'GET')
    const url = new URL(String(input))
    const path = url.pathname
    routes.push(path + url.search)
    if (path === '/api/auth/get-session') return Response.json({ user: { id: 'demo', name: 'Demo' } })
    if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Workspace' }])
    if (path === '/api/project') return Response.json([{ id: 'p', workspaceId: 'w', name: 'Project', slug: 'APP' }])
    if (path === '/api/task/tasks/p') {
      if (state.boardDenied) return new Response(null, { status: 403 })
      const relatedPage = Number(url.searchParams.get('relatedPage'))
      return Response.json({
        data: {
          id: 'p', includeSubtasks: false,
          columns: boardColumns.map(({ id, ...column }) => ({
            ...column, slug: id,
            tasks: id === 'peer-review' ? [{
              ...boardTask, labels: relatedPage === 1 ? [boardLabels[0]] : [{ name: 'Needs review' }],
            }] : [],
          })),
          plannedTasks: [{ id: 'planned-id', projectId: 'p', number: null, title: 'Planned task', status: 'planned', priority: 'none' }],
          archivedTasks: [],
        },
        pagination: { page: 1, totalPages: 1, relatedPage, relatedTotalPages: 2 },
      })
    }
    if (path === '/api/task/t') {
      if (state.taskDenied) return new Response(null, { status: 403 })
      const { assigneeImage: _image, ...task } = boardTask
      return Response.json({
        ...task, status: state.status, title: 'Fresh task title', description: 'Fresh description',
        labels: [boardLabels[0]],
      })
    }
    if (path === '/api/label/task/t') return state.labelsUnavailable
      ? new Response(null, { status: 403 }) : Response.json(boardLabels)
    if (path === '/api/activity/t') return Response.json([{
      id: 'status-event', taskId: 't', type: 'status_changed', userId: 'demo',
      createdAt: '2026-01-02T10:00:00.000Z',
      eventData: { oldStatus: 'peer-review', newStatus: 'accepted' },
    }])
    if (path === '/api/comment/t') return Response.json([{
      id: 'comment', taskId: 't', userId: 'reviewer', createdAt: '2026-01-01T10:00:00.000Z',
      content: 'Synthetic comment', user: { name: 'Reviewer', image: null },
    }])
    if (path === '/api/task-relation/t') return Response.json([{
      id: 'relation', sourceTaskId: 't', targetTaskId: 'next', relationType: 'blocks',
      targetTask: {
        id: 'next', projectId: 'p', number: 2, title: 'Dependent task', status: 'todo',
        isCompleted: false, userId: 'reviewer', assigneeName: 'Reviewer',
      },
    }])
    throw new Error('Unexpected request: ' + path + url.search)
  }
  return { worker, state, routes, async close() {
    globalThis.fetch = original
    await worker.deactivate()
  } }
}

test('preserves the tasks response and merges incomplete labels without per-task requests', async () => {
  const { worker, routes, close } = await readFixture()
  try {
    await worker.request('connect', config)
    routes.length = 0
    assert.deepEqual(await worker.request('tasks', { projectId: 'p' }), {
      tasks: [boardRow, {
        id: 'planned-id', key: 'planned-id', title: 'Planned task', status: 'planned', statusName: 'Запланировано',
        priority: 'none', assignee: '', mine: false, labels: [], isSubtask: false,
        bucket: 'backlog', assigned: false, labelDetails: [], dueDate: null,
      }],
      columns: boardColumns, includeSubtasks: false,
    })
    assert.deepEqual(routes, [
      '/api/auth/organization/list', '/api/project?workspaceId=w',
      '/api/task/tasks/p?page=1&relatedPage=1&limit=100',
      '/api/task/tasks/p?page=1&relatedPage=2&limit=100',
    ])
  } finally { await close() }
})

test('preserves fresh detail responses, custom status names and the board avatar fallback', async () => {
  const { worker, state, routes, close } = await readFixture()
  try {
    await worker.request('connect', config)
    await worker.request('tasks', { projectId: 'p' })
    routes.length = 0
    const task = { ...boardRow, title: 'Fresh task title', number: 1, description: 'Fresh description', url: context.expectedUrl }
    assert.deepEqual(await worker.request('detail', selection), { task })
    assert.deepEqual(routes, ['/api/task/t', '/api/label/task/t'])
    state.status = 'accepted'
    routes.length = 0
    assert.deepEqual(await worker.request('detail', selection), {
      task: { ...task, status: 'accepted', statusName: 'Accepted' },
    })
    assert.deepEqual(routes, ['/api/task/t', '/api/label/task/t'])
  } finally { await close() }
})

test('keeps partial detail labels and marks unavailable labels without failing the card', async () => {
  const { worker, state, routes, close } = await readFixture()
  try {
    await worker.request('connect', config)
    await worker.request('tasks', { projectId: 'p' })
    state.labelsUnavailable = true
    routes.length = 0
    assert.deepEqual(await worker.request('detail', selection), {
      task: {
        ...boardRow, title: 'Fresh task title', labels: ['Backend'], labelDetails: [boardLabels[0]],
        number: 1, description: 'Fresh description', url: context.expectedUrl, labelsUnavailable: true,
      },
    })
    assert.deepEqual(routes, ['/api/task/t', '/api/label/task/t'])
  } finally { await close() }
})

test('preserves taskSupplement references and custom status names in history without reloading the board', async () => {
  const { worker, routes, close } = await readFixture()
  try {
    await worker.request('connect', config)
    await worker.request('tasks', { projectId: 'p' })
    routes.length = 0
    assert.deepEqual(await worker.request('taskSupplement', selection), {
      activity: [
        { id: 'comment', type: 'comment', author: 'Reviewer', authorImage: '', createdAt: '2026-01-01T10:00:00.000Z', body: 'Synthetic comment' },
        { id: 'status-event', type: 'status_changed', author: 'Demo', authorImage: '', createdAt: '2026-01-02T10:00:00.000Z', body: 'Статус: Peer review → Accepted' },
      ],
      references: [{
        id: 'relation', kind: 'blocks', taskId: 'next', projectId: 'p', key: 'APP-2',
        title: 'Dependent task', status: 'todo', completed: false, assigned: true, assignee: 'Reviewer',
      }],
    })
    assert.deepEqual([...routes].sort(), ['/api/task/t', '/api/activity/t', '/api/comment/t', '/api/task-relation/t'].sort())
  } finally { await close() }
})

test('rejects inaccessible projects before requesting tasks, detail or taskSupplement data', async () => {
  const { worker, routes, close } = await readFixture()
  try {
    await worker.request('connect', config)
    await worker.request('projects')
    routes.length = 0
    await assert.rejects(worker.request('tasks', { projectId: 'missing' }), /Проект недоступен/)
    await assert.rejects(worker.request('detail', { ...selection, projectId: 'missing' }), /Проект недоступен/)
    await assert.rejects(worker.request('taskSupplement', { ...selection, projectId: 'missing' }), /Проект недоступен/)
    assert.deepEqual(routes, [])
  } finally { await close() }
})

test('propagates denied access without reading labels, activity or relations', async () => {
  const { worker, state, routes, close } = await readFixture()
  try {
    await worker.request('connect', config)
    await worker.request('tasks', { projectId: 'p' })
    state.taskDenied = true
    routes.length = 0
    await assert.rejects(worker.request('detail', selection), /403/)
    assert.deepEqual(routes, ['/api/task/t'])
    routes.length = 0
    await assert.rejects(worker.request('taskSupplement', selection), /403/)
    assert.deepEqual(routes, ['/api/task/t'])
    state.boardDenied = true
    routes.length = 0
    await assert.rejects(worker.request('tasks', { projectId: 'p' }), /403/)
    assert.deepEqual(routes, ['/api/task/tasks/p?page=1&relatedPage=1&limit=100'])
  } finally { await close() }
})

async function fixture() {
  const host = mockHost()
  const sent: string[] = []
  const created: hostCli.CreateWorktreeOptions[] = []
  const state = {
    userId: 'demo', taskNumber: 1, projectId: 'repo', availability: 'present', failCreation: false,
    beforeSend: async () => {},
  }
  const cli: typeof hostCli = {
    ...hostCli,
    supportsChatSend: async () => true,
    listChatGroups: async () => [{ id: state.projectId, label: 'Работа', chats: [{ id: 'chat', label: 'Исполнитель' }] }],
    sendChat: async (id, text) => {
      assert.equal(id, 'chat')
      await state.beforeSend()
      sent.push(text)
      return { accepted: true, requestId: 'request', queued: false }
    },
    listWorktreeOptions: async () => ({
      targets: [{ ...target, projectId: state.projectId }], parents: [], agents: [],
    }),
    createOrcaWorktree: async options => {
      created.push(options)
      if (state.failCreation) throw new Error('Создание не подтверждено.')
      return { worktreeId: 'tree1', branch: 'actual-branch', message: 'Готово.', promptDelivered: false }
    },
    listOrcaProjects: async () => [{ id: 'repo', label: 'Repo' }],
    listWorktreeEnvironments: async () => [{ id: 'local', label: 'Эта Orca' }],
    listKnownWorktrees: async () => {
      if (state.availability === 'offline') throw new Error('Нет связи')
      const id = state.availability === 'present' ? 'tree1' : 'different'
      return { trees: [{ id, branch: 'actual-branch' }], truncated: state.availability === 'truncated' }
    },
  }
  const worker = await mountWorker({ default: orca => registerHandlers(orca, cli) }, { host })
  const original = globalThis.fetch
  const routes: string[] = []
  globalThis.fetch = async (url, init) => {
    assert.equal(init?.method, 'GET')
    const path = new URL(String(url)).pathname
    routes.push(path)
    if (path === '/api/auth/get-session') return Response.json({ user: { id: state.userId, name: 'Демо' } })
    if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Workspace' }])
    if (path === '/api/project') return Response.json([{ id: 'p', workspaceId: 'w', name: 'Project', slug: 'APP' }])
    if (path === '/api/task/t') return Response.json({
      id: 't', projectId: 'p', number: state.taskNumber, status: 'todo', priority: 'high',
      title: 'Не передавать', description: 'Фрагмент\r\nиз карточки\n' + 'Личные данные'.repeat(8000),
    })
    if (path === '/api/github-integration/project/p') return Response.json({ branchPattern: 'gh/{number}' })
    throw new Error('Неожиданный маршрут ' + path)
  }
  return { worker, host, sent, created, state, routes, async close() {
    globalThis.fetch = original
    await worker.deactivate()
  } }
}

test('отправляет только подтверждённый текст и необязательную цитату даже при длинном описании', async () => {
  const { worker, sent, state, routes, close } = await fixture()
  try {
    await worker.request('connect', config)
    await worker.request('sendChat', chat)
    await worker.request('sendChat', { ...chat, excerpt: 'Фрагмент\nиз карточки' })
    assert.deepEqual(sent, [expected + '\n\nПроверь', expected + '\n\nФрагмент описания\n> Фрагмент\n> из карточки\n\nПроверь'])
    assert.equal(routes.some(path => path.includes('label')), false)
    await assert.rejects(worker.request('sendChat', { ...chat, excerpt: 'Уже исчез' }), /фрагмент/i)
    await assert.rejects(worker.request('sendChat', { ...chat, expectedUrl: 'https://stale.invalid' }), /адрес/)
    state.taskNumber = 2
    await assert.rejects(worker.request('sendChat', chat), /Номер/)
    state.taskNumber = 1
    state.projectId = 'moved'
    await assert.rejects(worker.request('sendChat', chat), /Чат/)
    assert.equal(sent.length, 2)
  } finally { await close() }
})

test('одно нажатие в другом экземпляре формы не дублирует активную отправку', async () => {
  const { worker, state, sent, close } = await fixture()
  let start!: () => void
  let release!: () => void
  const started = new Promise<void>(resolve => { start = resolve })
  const pending = new Promise<void>(resolve => { release = resolve })
  try {
    await worker.request('connect', config)
    state.beforeSend = () => { start(); return pending }
    const first = worker.request('sendChat', chat)
    await started
    await assert.rejects(worker.request('sendChat', chat), /уже отправляется/)
    release()
    await first
    assert.equal(sent.length, 1)
  } finally {
    release()
    await close()
  }
})

test('a manual pattern skips the integration query until the link is removed', async () => {
  const { worker, routes, close } = await fixture()
  try {
    await worker.request('connect', config)
    const { revision } = await worker.request('projectLinks')
    const saved = await worker.request('saveProjectLink', { kaneoId: 'p', orcaId: 'repo', pattern: 'feature/{id}', revision })
    assert.deepEqual(await worker.request('branchPattern', selection), { pattern: '', manual: 'feature/{id}' })
    assert.equal(routes.some(path => path.includes('-integration')), false)
    await worker.request('removeProjectLink', { kaneoId: 'p', revision: saved.revision })
    assert.deepEqual(await worker.request('branchPattern', selection), { pattern: 'gh/{number}' })
  } finally { await close() }
})

test('привязывает только подтверждённое дерево и проверяет ID в окружении, даже если ветки совпадают', async () => {
  const { worker, host, created, state, close } = await fixture()
  const list = async () => (await worker.request('linkedTrees', selection)).trees
  try {
    await worker.request('connect', config)
    state.projectId = 'other'
    await assert.rejects(worker.request('createWorktree', tree), /Проект недоступен/)
    assert.equal(created.length, 0)
    state.projectId = 'repo'
    state.failCreation = true
    await assert.rejects(worker.request('createWorktree', tree), /не подтверждено/)
    assert.deepEqual(await list(), [])
    state.failCreation = false
    const result = await worker.request('createWorktree', tree)
    assert.ok('worktreeId' in result)
    assert.equal(result.worktreeId, 'tree1')
    assert.equal(result.promptDelivered, false)
    assert.equal(created[1].source, '')
    assert.equal(created[1].prompt, '')
    assert.equal(JSON.stringify(created[1]).includes('demo.invalid'), false)
    await worker.request('createWorktree', { ...tree, includeTask: true, agent: 'codex', prompt: '- вопрос' })
    assert.equal(created[2].prompt, expected + '\n\n- вопрос')
    assert.deepEqual(await list(), [{ id: 'tree1', environment: 'local', branch: 'actual-branch', status: 'available' }])
    for (const [mode, status] of [['offline','unknown'], ['truncated','unknown'], ['missing','missing']]) {
      state.availability = mode
      assert.equal((await list())[0].status, status)
    }
    const stored = JSON.stringify(host.data().storage)
    assert.equal(stored.includes('вопрос') || stored.includes('demo.invalid') || stored.includes(config.apiKey), false)
    assert.deepEqual((await worker.request('linkedTrees', { ...selection, taskId: 'other' })).trees, [])
    state.userId = 'else'
    await worker.request('connect', config)
    assert.deepEqual(await list(), [])
    state.userId = 'demo'
    await worker.request('connect', { ...config, apiUrl: 'https://other.invalid' })
    assert.deepEqual(await list(), [])
    await worker.request('connect', config)
    assert.equal((await list()).length, 1)
    assert.deepEqual(host.refusals, [])
  } finally { await close() }
})
