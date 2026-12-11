import { assert, test } from 'orca/testing'
import { kaneoAvatarUrl, readAvatar } from './avatar.ts'
import { loadActivity } from './task-activity.ts'
import { checkConnection, getRelatedTasks, getTask, listProjects, listBoard, normalizeApiUrl, normalizeWebUrl, taskWebUrl } from './api'

const config = {
  apiUrl: 'https://api.example.test/kaneo/api/',
  webUrl: 'https://web.example.test/base',
  apiKey: 'fixture-only-key',
}
const fixture = { id: 't', projectId: 'p', number: 12, title: 'Проверить сборку', status: 'qa', priority: 'high' }

async function withResponses(routes: Record<string, unknown>, run: (calls: string[]) => Promise<void>) {
  const original = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.example.test')
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.credentials, 'omit')
    assert.equal(new Headers(init?.headers).get('x-api-key'), config.apiKey)
    assert.ok(!url.href.includes(config.apiKey))
    const path = url.pathname + url.search
    calls.push(path)
    if (!Object.hasOwn(routes, path)) throw new Error('В тесте нет данного маршрута')
    const value = routes[path]
    if (value instanceof Error) throw value
    return value instanceof Response ? value : Response.json(value)
  }
  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

test('проверяет пользователя по ключу и возвращает панели только id и имя', async () => {
  await withResponses({
    '/kaneo/api/auth/get-session': { session: { token: config.apiKey }, user: { id: 'u', name: 'Ирина', email: 'private@example.test' } },
  }, async () => {
    assert.deepEqual(await checkConnection(config), { id: 'u', name: 'Ирина' })
  })
  await withResponses({ '/kaneo/api/auth/get-session': null }, async () => {
    await assert.rejects(checkConnection(config), /не подтвердил пользователя/)
  })
})

test('собирает проекты всех рабочих пространств и передаёт workspaceId отдельно', async () => {
  await withResponses({
    '/kaneo/api/auth/organization/list': [{ id: 'w 1', name: 'Первое' }, { id: 'w2', name: 'Второе' }],
    '/kaneo/api/project?workspaceId=w+1': [{ id: 'p', workspaceId: 'w 1', name: 'Проект', slug: 'PR' }],
    '/kaneo/api/project?workspaceId=w2': [],
  }, async calls => {
    assert.deepEqual(await listProjects(config), [{ id: 'p', workspaceId: 'w 1', name: 'Проект', slug: 'PR', workspaceName: 'Первое' }])
    assert.equal(calls.length, 3)
  })
})

test('читает целую доску, реальные названия колонок, назначение, метки, backlog и архив', async () => {
  await withResponses({ '/kaneo/api/task/tasks/p?page=1&relatedPage=1': {
    data: {
      id: 'p',
      columns: [
        { slug: 'done', name: 'Готово', icon: 'CheckCircle2', isFinal: true, position: 2, tasks: [] },
        { slug: 'qa', name: 'Проверка', icon: 'Search', position: 1, tasks: [{ ...fixture, assigneeId: 'u', assigneeName: 'Ирина', labels: [{ name: 'QA' }] }] },
      ],
      plannedTasks: [{ ...fixture, id: 'next', status: 'planned', userId: 'u' }],
      archivedTasks: [{ ...fixture, id: 'old', status: 'archived' }],
    }, pagination: { page: 1, totalPages: 1 },
  } }, async calls => {
    const {tasks, columns} = await listBoard(config, 'p')
    assert.equal(calls.length, 1)
    assert.deepEqual(columns.map(column => [column.id, column.icon, column.isFinal]), [['qa', 'Search', false], ['done', 'CheckCircle2', true]])
    assert.deepEqual(tasks.map(t => t.bucket), ['tasks', 'backlog', 'backlog'])
    assert.deepEqual(tasks.map(t => [t.id, t.status, t.statusName, t.assigneeId, t.labels]), [
      ['t', 'qa', 'Проверка', 'u', ['QA']], ['next', 'planned', 'Запланировано', 'u', []], ['old', 'archived', 'Архив', null, []],
    ])
  })
})

test('открывает актуальную карточку и получает её метки только после проверки проекта', async () => {
  await withResponses({ '/kaneo/api/task/t': { ...fixture, description: 'Подробности' }, '/kaneo/api/label/task/t': [{ name: 'Релиз' }] }, async () => {
    const result = await getTask(config, 'p', 't')
    assert.equal(result.description, 'Подробности')
    assert.deepEqual(result.labels, ['Релиз'])
  })
  await withResponses({ '/kaneo/api/task/t': { ...fixture, projectId: 'another' } }, async calls => {
    await assert.rejects(getTask(config, 'p', 't'), /неожиданного формата/)
    assert.equal(calls.length, 1)
  })
})

test('не возвращает сырые ответы сервера, секреты и ошибки транспорта', async () => {
  for (const response of [
    new Response(config.apiKey, { status: 401 }),
    new Response(config.apiKey, { status: 502 }),
    new Response(config.apiKey),
    new Error(config.apiKey),
  ]) {
    await withResponses({ '/kaneo/api/auth/get-session': response }, async () => {
      await assert.rejects(checkConnection(config), err => err instanceof Error && !err.message.includes(config.apiKey))
    })
  }
})

test('различает URL для API и интерфейса и ограничивает небезопасные адреса', () => {
  assert.equal(normalizeApiUrl('http://127.0.0.1:1337'), 'http://127.0.0.1:1337/api')
  assert.equal(normalizeApiUrl('http://[::1]:1337/api/'), 'http://[::1]:1337/api')
  assert.equal(normalizeApiUrl('https://api'), 'https://api/api')
  assert.equal(normalizeApiUrl(config.apiUrl), 'https://api.example.test/kaneo/api')
  assert.equal(taskWebUrl(config.webUrl, 'w', 'p', 't/2'), 'https://web.example.test/base/dashboard/workspace/w/project/p/task/t%2F2')
  assert.throws(() => taskWebUrl(config.webUrl, 'w', '..', 't'))
  for (const url of ['http://example.test', 'http://127.0.0.1.example.test', 'https://secret@api.example.test', 'https://api.example.test/?token=key', 'javascript:alert(1)']) {
    assert.throws(() => normalizeApiUrl(url))
    assert.throws(() => normalizeWebUrl(url))
  }
})

test('собирает связанные метки каждой страницы задач по ID и сохраняет цвета', async () => {
  const page = (n: number, related: number, total: number, tasks: unknown[]) => ({
    data: { id: 'p', columns: [{ id: 'qa', name: 'Проверка', tasks }],
      plannedTasks: [], archivedTasks: [] },
    pagination: { page: n, totalPages: 2, relatedPage: related, relatedTotalPages: total },
  })
  const label = { id: 'l1', name: 'QA', color: '#124578' }
  const second = { id: 'l2', name: 'UI', color: '#598986' }
  await withResponses({
    '/kaneo/api/task/tasks/p?page=1&relatedPage=1': page(1, 1, 2, [{ ...fixture, labels: [label] }]),
    '/kaneo/api/task/tasks/p?page=1&relatedPage=2': page(1, 2, 2, [{ ...fixture, labels: [label, second] }]),
    '/kaneo/api/task/tasks/p?page=2&relatedPage=1': page(2, 1, 1, [{ ...fixture, id: 'b' }]),
  }, async calls => {
    const { tasks } = await listBoard(config, 'p')
    assert.deepEqual(tasks.map(task => task.id), ['t', 'b'])
    assert.deepEqual(tasks[0].labelDetails, [label, second])
    assert.deepEqual(tasks[0].labels, ['QA', 'UI'])
    assert.equal(calls.length, 3)
  })
  await withResponses({
    '/kaneo/api/task/tasks/p?page=1&relatedPage=1': page(1, 1, 1, [fixture]),
    '/kaneo/api/task/tasks/p?page=2&relatedPage=1': page(1, 1, 1, [fixture]),
  }, async () => { await assert.rejects(listBoard(config, 'p'), /неожиданного формата/) })
})

test('читает локальный аватар Kaneo по публичному адресу без учётных данных', async () => {
  const relative = '/api/user/avatar/fixture-photo'
  const absolute = 'https://api.example.test/kaneo/api/user/avatar/fixture-photo'
  assert.equal(kaneoAvatarUrl(config, relative), absolute)
  assert.equal(kaneoAvatarUrl(config, 'https://images.example.test/api/user/avatar/photo'), '')
  assert.equal(kaneoAvatarUrl(config, absolute + '?query=value'), '')

  const original = globalThis.fetch
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), absolute)
      assert.equal(init?.credentials, 'omit')
      assert.equal(init?.redirect, 'error')
      assert.equal(new Headers(init?.headers).get('x-api-key'), null)
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        headers: { 'Content-Type': 'image/png' },
      })
    }
    const signal = new AbortController().signal
    assert.equal(await readAvatar(config, relative, signal), 'data:image/png;base64,iVBORw==')
    assert.equal(await readAvatar(config, 'https://images.example.test/photo.png', signal), '')
  } finally { globalThis.fetch = original }
})

test('объединяет комментарии и события без повторения и сохраняет авторов', async () => {
  const comment = {
    id: 'c', taskId: 't', userId: 'u2', content: '**Результат**',
    createdAt: '2026-12-11T00:00:00Z', user: { name: 'Ирина', image: '/api/user/avatar/fixture-photo' },
  }
  await withResponses({
    '/kaneo/api/comment/t': [comment],
    '/kaneo/api/activity/t': [
      { ...comment, type: 'comment' },
      { id: 's', taskId: 't', userId: 'u1', createdAt: '2026-12-10T00:00:00Z',
        content: null, type: 'status_changed', eventData: {oldStatus: 'qa', newStatus: 'done'} },
      { id: 'i', taskId: 't', userId: null, createdAt: '2026-12-12T00:00:00Z',
        content: 'Импорт', type: 'comment', externalUserName: 'Олег' },
    ],
  }, async () => {
    const activity = await loadActivity(config, 't', 'w', { id: 'u1', name: 'Ольга' },
      new Map([['qa', 'Проверка'], ['done', 'Готово']]))
    assert.deepEqual(activity.map(({ id, author, body }) => [id, author, body]), [
      ['s', 'Ольга', 'Статус: Проверка → Готово'], ['c', 'Ирина', '**Результат**'], ['i', 'Олег', 'Импорт'],
    ])
    assert.equal(activity[1].authorImage, 'https://api.example.test/kaneo/api/user/avatar/fixture-photo')
  })
})

test('различает подзадачу, родителя и направления блокировки', async () => {
  const related = { id: 't2', title: 'Связь', status: 'qa', isCompleted: true, number: 42, projectId: 'q' }
  const link = (id: string, type: string, fromTask: boolean) => ({
    id, relationType: type, sourceTaskId: fromTask ? 't' : 't2', targetTaskId: fromTask ? 't2' : 't',
    sourceTask: fromTask ? null : related, targetTask: fromTask ? related : null,
  })
  await withResponses({
    '/kaneo/api/task-relation/t': [
      link('child', 'subtask', true), link('parent', 'subtask', false), link('out', 'blocks', true),
      link('in', 'blocks', false), link('peer', 'related', false),
    ],
  }, async () => {
    const relations = await getRelatedTasks(config, 't')
    assert.deepEqual(relations.map(row => row.kind), ['child', 'parent', 'blocks', 'blocked_by', 'related'])
    assert.ok(relations.every(row => row.taskId === 't2' && row.projectId === 'q' && row.completed))
  })
})
