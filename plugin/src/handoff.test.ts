import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca/worker'
import type { PluginRequestInput } from 'orca'
import type { TaskRow } from './protocol.ts'
import * as hostCli from './chat.ts'
import { revision } from './workflow-preferences.ts'
import { treeKey } from './tree-links.ts'
import { OutcomeUnknown } from './orca-receipts.ts'
import { registerHandlers } from './worker.ts'

const config = { apiUrl: 'https://api.invalid', webUrl: 'https://demo.invalid', apiKey: 'fixture-key' }
const selection = { projectId: 'p', taskId: 't' }
const context = {
  ...selection, orcaProjectId: 'repo', expectedKey: 'APP-1', excerpt: '',
  expectedUrl: config.webUrl + '/dashboard/workspace/w/project/p/task/t',
}
const chatInput = { ...context, instruction: 'Проверь', chatId: 'chat' }
const treeInput: Omit<PluginRequestInput<'createWorktree'>, 'connectionId'> = {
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
  priority: 'high', assignee: 'Demo', assigneeId: 'demo', number: 1, mine: true, labels: ['Backend', 'Needs review'],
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
        priority: 'none', assignee: '', assigneeId: null, number: null, mine: false, labels: [], isSubtask: false,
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

async function fixture(options: Parameters<typeof mockHost>[0] = {}) {
  const local = { id: 'tree1', path: '/synthetic', projectId: 'repository', hostId: 'local', kind: 'worktree', name: 'Demo', branch: 'task/app-1' }
  const host = mockHost({ ...options, results: {
    'workspace.list': { workspaces: [local], truncated: false },
    'project.list': { projects: [{ id: 'repository', kind: 'git', name: 'Repo', hostId: 'local', path: '/synthetic' }], truncated: false },
    ...options.results,
  } })
  const sent: string[] = []
  const created: hostCli.CreateWorktreeOptions[] = []
  const state = {
    userId: 'demo', slug: 'APP', taskNumber: 1, projectId: 'repo', availability: 'present', failCreation: false,
    beforeSend: async () => {}, beforeReceipt: () => {}, denied: '', hostId: 'local', failIndex: false,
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
      targets: [{ ...target, projectId: state.projectId, hostId: state.hostId }], parents: [], agents: [],
    }),
    createOrcaWorktree: async options => {
      created.push(options)
      if (state.failCreation) throw new Error('Создание не подтверждено.')
      state.beforeReceipt()
      return { worktreeId: 'tree1', branch: 'actual-branch', message: 'Готово.', promptDelivered: false }
    },
    listOrcaProjects: async () => [{ id: 'repo', label: 'Repo' }],
    listWorktreeEnvironments: async () => [{ id: 'local', label: 'Эта Orca' }],
    localInventory: async () => ({
      complete: state.availability !== 'truncated',
      trees: state.availability === 'present' ? [{ ...local, repoId: 'repository', projectId: 'repo' }] : [],
      projects: [{ id: 'repo', kind: 'git', displayName: 'Repo', sourceRepoIds: ['repository'] }],
    }),
    listKnownWorktrees: async () => {
      if (state.availability === 'offline') throw new Error('Нет связи')
      const id = state.availability === 'present' ? 'tree1' : 'different'
      return { trees: [{ id, hostId: 'local', projectId: 'repo', branch: 'actual-branch' }], truncated: state.availability === 'truncated' }
    },
  }
  const worker = await mountWorker({ default: orca => registerHandlers({
    ...orca, storage: { ...orca.storage, async set(key, value) {
      if (state.failIndex && key.startsWith('links-v1-')) throw new Error('full')
      return orca.storage.set(key, value)
    } },
  }, cli) }, { host })
  const original = globalThis.fetch
  const routes: string[] = []
  globalThis.fetch = async (url, init) => {
    assert.equal(init?.method, 'GET')
    const path = new URL(String(url)).pathname
    routes.push(path)
    if (path === '/api/auth/get-session') return Response.json({ user: { id: state.userId, name: 'Демо' } })
    if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Workspace' }])
    if (path === '/api/project') return Response.json([{ id: 'p', workspaceId: 'w', name: 'Project', slug: state.slug }])
    if (path === '/api/task/tasks/p') return Response.json({
      data: { id: 'p', columns: [{ id: 'todo', slug: 'todo', name: 'Todo', position: 0, icon: null,
        isFinal: false, tasks: [boardTask] }], archivedTasks: [], plannedTasks: [] },
      pagination: { page: 1, totalPages: 1, relatedPage: 1, relatedTotalPages: 1 },
    })
    if (state.denied && path === '/api/task/' + state.denied) return new Response(null, { status: 403 })
    if (['/api/task/t', '/api/task/other', '/api/task/third'].includes(path)) return Response.json({
      id: path.slice('/api/task/'.length), projectId: 'p', number: state.taskNumber, status: 'todo', priority: 'high',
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

test('rejects stale and missing form identities before any task read or CLI effect', async () => {
  const { worker, sent, created, state, routes, close } = await fixture()
  try {
    const first = await worker.request('connect', config)
    state.userId = 'other'
    await worker.request('connect', config)
    routes.length = 0
    for (const connectionId of [first.connectionId, '']) {
      await assert.rejects(worker.request('sendChat', { ...chatInput, connectionId }), /Подключение/)
      await assert.rejects(worker.request('createWorktree', { ...treeInput, connectionId }), /Подключение/)
    }
    // Older panels can post requests that lack the identity field entirely.
    await assert.rejects(worker.request('sendChat', chatInput as PluginRequestInput<'sendChat'>), /Подключение/)
    await assert.rejects(worker.request('createWorktree', treeInput as PluginRequestInput<'createWorktree'>), /Подключение/)
    assert.deepEqual([routes, sent, created], [[], [], []])
    assert.deepEqual((await worker.request('linkedWork', selection)).trees, [])
  } finally { await close() }
})

test('a project key change invalidates both previews without a panel refresh', async () => {
  const { worker, sent, created, state, close } = await fixture()
  try {
    const { connectionId } = await worker.request('connect', config)
    await worker.request('projects')
    state.slug = 'NEW'
    await assert.rejects(worker.request('sendChat', { ...chatInput, connectionId }), /Номер/)
    await assert.rejects(worker.request('createWorktree', { ...treeInput, connectionId }), /Номер/)
    assert.deepEqual([sent, created], [[], []])
  } finally { await close() }
})

test('отправляет только подтверждённый текст и необязательную цитату даже при длинном описании', async () => {
  const { worker, sent, state, routes, close } = await fixture()
  try {
    const { connectionId } = await worker.request('connect', config)
    const chat = { ...chatInput, connectionId }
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
    const { connectionId } = await worker.request('connect', config)
    const chat = { ...chatInput, connectionId }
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
  const list = async () => (await worker.request('linkedWork', selection)).trees
  try {
    const { connectionId } = await worker.request('connect', config)
    const tree = { ...treeInput, connectionId }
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
    const links = await list()
    assert.equal(links.length, 1)
    assert.deepEqual(links[0].tree, { id: revision('tree1'), projectId: 'repo', hostId: 'local', environment: 'local' })
    assert.equal(links[0].branch, 'actual-branch')
    assert.equal(links[0].status, 'available')
    assert.equal(JSON.stringify(links).includes('tree1'), false)
    for (const [mode, status] of [['offline','unknown'], ['truncated','unknown'], ['missing','missing']]) {
      state.availability = mode
      assert.equal((await list())[0].status, status)
    }
    const stored = JSON.stringify(host.data().storage)
    assert.equal(stored.includes('вопрос') || stored.includes('demo.invalid') || stored.includes(config.apiKey), false)
    assert.deepEqual((await worker.request('linkedWork', { ...selection, taskId: 'other' })).trees, [])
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

test('only links a verified local worktree, rejects stale edits and unlinks an exact missing edge', async () => {
  const { worker, state, routes, sent, created, close } = await fixture()
  try {
    await worker.request('connect', config)
    const snapshot = await worker.request('linkedWork', selection)
    const { choices } = await worker.request('treeChoices', selection)
    assert.equal(choices.length, 1)
    assert.equal(choices[0].suggested, true)
    const ref = choices[0].tree
    assert.deepEqual(ref, { id: revision('tree1'), environment: 'local', hostId: 'local', projectId: 'repo' })
    const edit = { ...selection, tree: ref, revision: snapshot.revision }
    await assert.rejects(worker.request('linkExistingTree', { ...edit, tree: { ...ref, hostId: 'ssh:peer' } }))
    state.availability = 'missing'
    await assert.rejects(worker.request('linkExistingTree', edit))
    state.availability = 'present'
    const linked = await worker.request('linkExistingTree', edit)
    assert.equal(linked.trees.length, 1)
    assert.equal(linked.trees[0].primary, true)
    assert.ok(routes.includes('/api/task/t'))
    const reverse = await worker.request('linkedTasks', { tree: ref })
    assert.deepEqual(reverse.tasks, [selection])
    assert.equal(reverse.revision, linked.revision)
    assert.ok(reverse.connectionId)
    await assert.rejects(worker.request('linkExistingTree', edit))
    const remove = { ...selection, edgeId: linked.trees[0].id, revision: linked.revision }
    await worker.request('connect', config)
    await assert.rejects(worker.request('unlinkTaskTree', remove))
    state.availability = 'missing'
    const current = await worker.request('linkedWork', selection)
    assert.equal(current.trees[0].status, 'missing')
    await assert.rejects(worker.request('setPrimaryTask', { ...remove, revision: current.revision }))
    await worker.request('unlinkTaskTree', { ...remove, revision: current.revision })
    assert.deepEqual((await worker.request('linkedTasks', { tree: ref })).tasks, [])
    assert.deepEqual([created, sent], [[], []])
  } finally { await close() }
})

test('imports before board filtering without extra task reads and exposes incomplete coverage on failure', async () => {
  const key = treeKey(revision(config.apiUrl + '/api', 'demo'), 'p', 't')
  for (const fail of [false, true]) {
    const { worker, routes, host, close } = await fixture({
      storage: { [key]: [{ id: 'tree1', environment: 'local', branch: 'demo' }] },
      results: fail ? { 'storage.set': () => { throw new Error('full') } } : {},
    })
    try {
      await worker.request('connect', config)
      const ref = { id: revision('tree1'), environment: 'local', hostId: 'local', projectId: 'repo' }
      assert.equal((await worker.request('linkedTasks', { tree: ref })).complete, false)
      await worker.request('tasks', { projectId: 'p' })
      assert.equal(routes.includes('/api/task/t'), false)
      const result = await worker.request('linkedTasks', { tree: ref })
      assert.equal(result.complete, !fail)
      if (fail) assert.ok(result.warning)
      else assert.deepEqual(result.primary, selection)
      assert.ok(host.data().storage[key])
    } finally { await close() }
  }
})

test('checks durable storage before starting a worktree', async () => {
  const { worker, created, close } = await fixture({ results: { 'storage.set': () => { throw new Error('full') } } })
  try {
    const { connectionId } = await worker.request('connect', config)
    await assert.rejects(worker.request('createWorktree', { ...treeInput, connectionId }), /Создание не запускалось/)
    assert.equal(created.length, 0)
  } finally { await close() }
})

test('concurrent imports of the same board preserve complete coverage immediately', async () => {
  const key = treeKey(revision(config.apiUrl + '/api', 'demo'), 'p', 't')
  const { worker, close } = await fixture({
    storage: { [key]: [{ id: 'tree1', environment: 'local', branch: 'demo' }] },
  })
  try {
    await worker.request('connect', config)
    const load = () => worker.request('tasks', { projectId: 'p' })
    await Promise.all([load(), load()])
    const { trees, complete } = await worker.request('linkedWork', selection)
    assert.equal(trees.length, 1)
    assert.equal(complete, true)
    assert.ok(trees[0].tree)
    assert.equal((await worker.request('linkedTasks', { tree: trees[0].tree })).complete, true)
  } finally { await close() }
})

test('a failed index write after creation survives restart until manual recovery of that task', async () => {
  const first = await fixture()
  try {
    const { connectionId } = await first.worker.request('connect', config)
    first.state.beforeReceipt = () => first.host.respond('storage.set', () => { throw new Error('full') })
    const result = await first.worker.request('createWorktree', { ...treeInput, connectionId })
    assert.ok('worktreeId' in result && result.message.includes('Не удалось сохранить связь'))
    assert.equal(first.created.length, 1)
    assert.equal((await first.worker.request('linkedWork', selection)).complete, false)
  } finally { await first.close() }
  const { worker, close, created } = await fixture({ storage: first.host.data().storage as Record<string, JsonValue> })
  try {
    await worker.request('connect', config)
    const snapshot = await worker.request('linkedWork', selection)
    assert.equal(snapshot.complete, false)
    assert.equal((await worker.request('linkedWork', { ...selection, taskId: 'other' })).complete, true)
    const ref = (await worker.request('treeChoices', selection)).choices[0].tree
    assert.equal((await worker.request('linkedTasks', { tree: ref })).complete, false)
    const linked = await worker.request('linkExistingTree', { ...selection, tree: ref, revision: snapshot.revision })
    assert.equal(linked.complete, false)
    assert.ok(linked.pendingCheckId)
    await assert.rejects(worker.request('confirmTreeCheck', {
      ...selection, revision: linked.revision, checkId: 'other',
    }))
    await worker.request('confirmTreeCheck', {
      ...selection, revision: linked.revision, checkId: linked.pendingCheckId,
    })
    assert.equal((await worker.request('linkedWork', selection)).complete, true)
    assert.equal((await worker.request('linkedTasks', { tree: ref })).complete, true)
    assert.equal(created.length, 0)
  } finally { await close() }
})

test('an uncertain creation blocks a second attempt after restart until explicitly checked', async () => {
  const first = await fixture()
  try {
    const { connectionId } = await first.worker.request('connect', config)
    first.state.beforeReceipt = () => { throw new OutcomeUnknown('Unconfirmed') }
    const result = await first.worker.request('createWorktree', { ...treeInput, connectionId })
    assert.ok('unconfirmed' in result)
    assert.ok(first.worker.posts.some(post => post.event === 'treeLinks.changed'))
    assert.equal(first.created.length, 1)
  } finally { await first.close() }
  const { worker, close, created } = await fixture({ storage: first.host.data().storage as Record<string, JsonValue> })
  try {
    const { connectionId } = await worker.request('connect', config)
    await assert.rejects(worker.request('createWorktree', { ...treeInput, connectionId }), /проверьте/i)
    assert.equal(created.length, 0)
    const pending = await worker.request('linkedWork', selection)
    assert.ok(pending.pendingCheckId)
    await worker.request('confirmTreeCheck', {
      ...selection, revision: pending.revision, checkId: pending.pendingCheckId,
    })
    assert.equal(created.length, 0)
    await worker.request('createWorktree', { ...treeInput, connectionId })
    assert.equal(created.length, 1)
  } finally { await close() }
})

test('a known unreachable receipt can be acknowledged once without creating or linking another tree', async () => {
  const first = await fixture()
  try {
    const { connectionId } = await first.worker.request('connect', config)
    first.state.hostId = 'ssh:peer'
    first.state.failIndex = true
    const result = await first.worker.request('createWorktree', { ...treeInput, connectionId })
    assert.ok('worktreeId' in result && result.message.includes('Не удалось сохранить связь'))
    assert.equal(first.created.length, 1)
  } finally { await first.close() }
  const storage = first.host.data().storage as Record<string, JsonValue>
  const key = Object.keys(storage).find(row => row.startsWith('pending-link-'))
  assert.ok(key)
  assert.deepEqual(storage[key], {
    task: revision('p', 't'), target: revision('local', 'ssh:peer', 'repo'), tree: revision('tree1'),
  })
  const { worker, close, created, host } = await fixture({ storage })
  try {
    await worker.request('connect', config)
    const pending = await worker.request('linkedWork', selection)
    assert.ok(!pending.complete && pending.pendingCheckId)
    assert.ok(pending.warning?.includes('Связь с созданным деревом не сохранена'))
    const input = { ...selection, revision: pending.revision, checkId: pending.pendingCheckId }
    await assert.rejects(worker.request('confirmTreeCheck', { ...input, taskId: 'other' }))
    await assert.rejects(worker.request('confirmTreeCheck', { ...input, checkId: 'other' }))
    assert.ok(host.data().storage[key])
    const result = await worker.request('confirmTreeCheck', input)
    assert.ok(result.complete)
    assert.deepEqual([result.trees, created], [[], []])
    await assert.rejects(worker.request('confirmTreeCheck', input))
  } finally { await close() }
})

test('remapping a project keeps existing tree identities and only one panel can publish a given revision', async () => {
  const { worker, close } = await fixture()
  try {
    await worker.request('connect', config)
    const { choices } = await worker.request('treeChoices', selection)
    const before = await worker.request('linkedWork', selection)
    const input = { ...selection, tree: choices[0].tree, revision: before.revision }
    const writes = await Promise.allSettled([
      worker.request('linkExistingTree', input), worker.request('linkExistingTree', input),
    ])
    assert.equal(writes.filter(w => w.status === 'fulfilled').length, 1)
    const links = await worker.request('projectLinks')
    const pair = await worker.request('saveProjectLink', { kaneoId: 'p', orcaId: 'repo', pattern: '', revision: links.revision })
    await worker.request('removeProjectLink', { kaneoId: 'p', revision: pair.revision })
    const after = await worker.request('linkedTasks', { tree: input.tree })
    assert.deepEqual(after.primary, selection)
    assert.equal(after.complete, true)
    assert.deepEqual((await worker.request('linkedTasks', { tree: { ...input.tree, hostId: 'remote' } })).tasks, [])
    const settings = await worker.request('workflowPreferences')
    assert.equal(settings.treeLayout, 'rows')
    await worker.request('updateWorkflow', { change: { kind: 'treeLayout', layout: 'chips' }, revision: settings.revision })
    await worker.request('connect', config)
    assert.equal((await worker.request('linkedWork', selection)).layout, 'chips')
  } finally { await close() }
})

test('denied successors leave the full membership and primary unchanged', async () => {
  const { worker, state, close } = await fixture()
  try {
    await worker.request('connect', config)
    const ref = (await worker.request('treeChoices', selection)).choices[0].tree
    const add = async (taskId: string) => {
      const current = await worker.request('linkedWork', selection)
      await worker.request('linkExistingTree', { ...selection, taskId, tree: ref, revision: current.revision })
    }
    await add('t')
    for (const id of ['other', 'third']) {
      await add(id)
      const before = await worker.request('linkedWork', selection)
      state.denied = 'other'
      await assert.rejects(worker.request('linkedWork', { ...selection, taskId: 'other' }), /403/)
      await assert.rejects(worker.request('unlinkTaskTree', {
        ...selection, edgeId: before.trees[0].id, revision: before.revision,
        ...(id === 'third' && { replacement: { projectId: 'p', taskId: 'other' } }),
      }), /403/)
      state.denied = ''
      const after = await worker.request('linkedTasks', { tree: ref })
      assert.equal(after.revision, before.revision)
      assert.deepEqual(after.primary, selection)
      assert.equal(after.tasks.length, id === 'other' ? 2 : 3)
    }
  } finally { await close() }
})

test('scopes board views, favorites and the last twelve distinct visits without reading task details', async () => {
  const { worker, state, routes, close } = await fixture()
  try {
    const connection = await worker.request('connect', config)
    const project = { projectId: 'p', connectionId: connection.connectionId }
    const load = () => worker.request('boardViews', project)
    let board = await load()
    const save = async (change: PluginRequestInput<'changeBoardViews'>['change']) => {
      board = await worker.request('changeBoardViews', { ...project, revision: board.revision, change })
    }
    const first = board.revision
    const query = { ...board.query, text: 'Demo', mine: true, quick: 'recent' as const }
    await save({ kind: 'query', query })
    assert.equal(board.query.text, '')
    await save({ kind: 'create', name: 'Recent', query })
    const id = board.views[0].id
    assert.deepEqual(board.views[0].query, query)
    await save({ kind: 'rename', name: 'New', id })
    await save({ kind: 'default', id })
    assert.equal((await load()).defaultId, id)
    await assert.rejects(worker.request('changeBoardViews', { ...project, revision: first, change: { kind: 'delete', id } }), /изменились/)
    await assert.rejects(save({ kind: 'query', query: { ...query, sort: 'bad' as never } }))
    assert.equal((await load()).views[0].name, 'New')
    await save({ kind: 'favorite', taskId: 't', pinned: true })
    await save({ kind: 'favorite', taskId: 't', pinned: true })
    assert.deepEqual(board.pinned, ['t'])
    for (let i = 0; i < 13; i++) await save({ kind: 'visit', taskId: String(i) })
    await save({ kind: 'visit', taskId: '5' })
    assert.deepEqual(board.recent, ['5', '12', '11', '10', '9', '8', '7', '6', '4', '3', '2', '1'])
    assert.equal(routes.some(path => path.includes('/task/')), false)
    await assert.rejects(worker.request('boardViews', { ...project, projectId: 'private' }), /недоступен/)
    state.userId = 'other'
    const other = await worker.request('connect', config)
    await assert.rejects(load(), /Подключение/)
    await assert.rejects(save({ kind: 'visit', taskId: 'old' }), /Подключение/)
    project.connectionId = other.connectionId
    assert.deepEqual((await load()).views, [])
    state.userId = 'demo'
    project.connectionId = (await worker.request('connect', config)).connectionId
    await assert.rejects(save({ kind: 'delete', id }), /изменились/)
    board = await load()
    assert.deepEqual(board.pinned, ['t'])
    await save({ kind: 'delete', id })
    assert.equal(board.defaultId, '')
    assert.equal(board.query.mine, true)
    await save({ kind: 'favorite', taskId: 't', pinned: false })
    assert.deepEqual(board.pinned, [])
  } finally { await close() }
})

test('merges concurrent visits without rebasing stale edits or crossing connection boundaries', async () => {
  const { worker, close } = await fixture()
  try {
    const { connectionId } = await worker.request('connect', config)
    const project = { projectId: 'p', connectionId }
    const { revision } = await worker.request('boardViews', project)
    const visit = (taskId: string) => worker.request('changeBoardViews', {
      ...project, revision, change: { kind: 'visit', taskId },
    })
    await Promise.all([visit('first'), visit('second')])
    assert.deepEqual((await worker.request('boardViews', project)).recent, ['second', 'first'])
    await worker.request('connect', config)
    await assert.rejects(visit('old'), /Подключение/)
  } finally { await close() }
})
