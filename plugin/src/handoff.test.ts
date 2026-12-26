import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { PluginRequestInput } from 'orca'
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

test('ручной шаблон исключает лишние запросы к интеграциям, удаление восстанавливает шаблон Kaneo', async () => {
  const { worker, routes, close } = await fixture()
  try {
    await worker.request('connect', config)
    await worker.request('saveProjectLink', { kaneoId: 'p', orcaId: 'repo', pattern: 'feature/{id}' })
    assert.deepEqual(await worker.request('branchPattern', selection), { pattern: '', manual: 'feature/{id}' })
    assert.equal(routes.some(path => path.includes('-integration')), false)
    await worker.request('removeProjectLink', { kaneoId: 'p' })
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
