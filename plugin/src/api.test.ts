import { assert, test } from 'orca/testing'
import { kaneoAvatarUrl, readAvatar } from './avatar.ts'
import { loadActivity } from './task-activity.ts'
import { checkConnection, getRelatedTasks, getTask, listProjects, listBoard, listTaskRelations, normalizeApiUrl, normalizeWebUrl, taskWebUrl } from './api'

const config = {
  apiUrl: 'https://api.example.test/kaneo/api/',
  webUrl: 'https://web.example.test/base',
  apiKey: 'fixture-only-key',
}
const fixture = { id: 't', projectId: 'p', number: 12, title: 'Проверить сборку', status: 'qa', priority: 'high' }
const boardPath = (page: number, relatedPage = 1) => `/kaneo/api/task/tasks/p?page=${page}&relatedPage=${relatedPage}&limit=100`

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

test('сохраняет доступные проекты и предупреждает о неполном списке рабочих пространств', async () => {
  const warnings: string[] = []
  await withResponses({
    '/kaneo/api/auth/organization/list': [{ id: 'w1', name: 'Первое' }, { id: 'w2', name: 'Второе' }, { id: 'w3', name: 'Третье' }],
    '/kaneo/api/project?workspaceId=w1': new Response(config.apiKey, { status: 403 }),
    '/kaneo/api/project?workspaceId=w2': [{ id: 'p', workspaceId: 'w2', name: 'Проект', slug: 'PR' }],
    '/kaneo/api/project?workspaceId=w3': [
      { id: 'q', workspaceId: 'w3', name: 'Другой', slug: 'Q' },
      { id: 'r', workspaceId: 'w4', name: 'Чужой', slug: 'R' },
    ],
  }, async () => {
    const projects = await listProjects(config, warning => warnings.push(warning))
    assert.deepEqual(projects.map(row => row.id), ['p'])
    assert.equal(warnings.length, 1)
    assert.ok(warnings[0].includes('2 из 3') && !warnings[0].includes(config.apiKey))
  })
  await withResponses({
    '/kaneo/api/auth/organization/list': [{ id: 'w1', name: 'Первое' }],
    '/kaneo/api/project?workspaceId=w1': new Response(null, { status: 403 }),
  }, async () => { await assert.rejects(listProjects(config), /403/) })
})

test('при отклонении ключа или ограничении частоты прекращает запросы к остальным пространствам', async () => {
  for (const status of [401, 429]) {
    await withResponses({
      '/kaneo/api/auth/organization/list': [{ id: 'w1', name: 'Первое' }, { id: 'w2', name: 'Второе' }],
      '/kaneo/api/project?workspaceId=w1': new Response(null, { status }),
      '/kaneo/api/project?workspaceId=w2': [],
    }, async calls => {
      await assert.rejects(listProjects(config), new RegExp(String(status)))
      assert.equal(calls.length, 2)
    })
  }
})

test('читает целую доску, реальные названия колонок, назначение, метки, backlog и архив', async () => {
  await withResponses({ [boardPath(1)]: {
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

test('читает 500 задач вместе с архивом за пять запросов на Kaneo без relatedPage', async () => {
  const routes: Record<string, unknown> = {}
  for (let page = 1; page <= 5; page++) {
    const tasks = Array.from({ length: 100 }, (_, index) => ({
      ...fixture, id: `task-${(page - 1) * 100 + index}`, status: page === 5 ? 'archived' : 'qa',
    }))
    routes[boardPath(page)] = {
      data: { id: 'p', columns: [{ slug: 'qa', name: 'Проверка', tasks: page < 5 ? tasks : [] }],
        archivedTasks: page === 5 ? tasks : [], plannedTasks: [] },
      pagination: { page, pageSize: 100, totalPages: 5, total: 500 },
    }
  }
  await withResponses(routes, async calls => {
    const result = await listBoard(config, 'p')
    assert.equal(calls.length, 5)
    assert.equal(result.tasks.length, 500)
    assert.equal(result.tasks.filter(task => task.bucket === 'backlog').length, 100)
  })
})

test('отмена доски прерывает запрос страницы меток и исключает загрузку следующих страниц', async () => {
  const controller = new AbortController()
  const original = globalThis.fetch
  let requests = 0
  let aborted = false
  try {
    globalThis.fetch = async (input, init) => {
      requests++
      if (requests === 1) return Response.json({
        data: { id: 'p', columns: [], plannedTasks: [], archivedTasks: [] },
        pagination: { page: 1, totalPages: 2, relatedPage: 1, relatedTotalPages: 2 },
      })
      assert.ok(String(input).endsWith(boardPath(1, 2)))
      controller.abort()
      aborted = !!init?.signal?.aborted
      throw new Error('Сетевой запрос отменён')
    }
    await assert.rejects(listBoard(config, 'p', controller.signal), error => error === controller.signal.reason)
    assert.ok(aborted)
    await assert.rejects(listBoard(config, 'p', controller.signal), error => error === controller.signal.reason)
    assert.equal(requests, 2)
  } finally { globalThis.fetch = original }
})

test('старый Kaneo без маршрута связей проекта сохраняет плоский список, другие ошибки не скрываются', async () => {
  await withResponses({ '/kaneo/api/task-relation/project/p': new Response(null, { status: 404 }) }, async () => {
    assert.deepEqual(await listTaskRelations(config, 'p'), [])
  })
  await withResponses({ '/kaneo/api/task-relation/project/p': new Response(null, { status: 503 }) }, async () => {
    await assert.rejects(listTaskRelations(config, 'p'), /503/)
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

test('отдельный сбой меток сохраняет данные карточки и имеющиеся в ней метки', async () => {
  for (const labels of [new Response(config.apiKey, { status: 403 }), new Error(config.apiKey), { invalid: true }]) {
    await withResponses({
      '/kaneo/api/task/t': { ...fixture, description: 'Подробности', labels: [{ name: 'QA' }] },
      '/kaneo/api/label/task/t': labels,
    }, async () => {
      const task = await getTask(config, 'p', 't')
      assert.equal(task.description, 'Подробности')
      assert.deepEqual(task.labels, ['QA'])
      assert.equal(task.labelsUnavailable, true)
      assert.ok(!JSON.stringify(task).includes(config.apiKey))
    })
  }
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
    [boardPath(1)]: page(1, 1, 2, [{ ...fixture, labels: [label] }]),
    [boardPath(1, 2)]: page(1, 2, 2, [{ ...fixture, labels: [label, second] }]),
    [boardPath(2)]: page(2, 1, 1, [{ ...fixture, id: 'b' }]),
  }, async calls => {
    const { tasks } = await listBoard(config, 'p')
    assert.deepEqual(tasks.map(task => task.id), ['t', 'b'])
    assert.deepEqual(tasks[0].labelDetails, [label, second])
    assert.deepEqual(tasks[0].labels, ['QA', 'UI'])
    assert.equal(calls.length, 3)
  })
  await withResponses({
    [boardPath(1)]: page(1, 1, 1, [fixture]),
    [boardPath(2)]: page(1, 1, 1, [fixture]),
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

test('не выдаёт сбой истории за отсутствие событий и показывает доступную часть с предупреждением', async () => {
  const user = { id: 'u', name: 'Ирина' }
  const comment = { id: 'c', taskId: 't', userId: 'u', content: 'Результат', createdAt: '2026-12-11T00:00:00Z', user }
  const warnings: string[] = []
  const load = () => loadActivity(config, 't', 'w', user, new Map(), warning => warnings.push(warning))
  const unavailable = () => new Response(config.apiKey, { status: 503 })
  await withResponses({ '/kaneo/api/activity/t': unavailable(), '/kaneo/api/comment/t': [] }, async () => {
    await assert.rejects(load(), /503/)
  })
  await withResponses({ '/kaneo/api/activity/t': [], '/kaneo/api/comment/t': unavailable() }, async () => {
    await assert.rejects(load(), /503/)
  })
  await withResponses({ '/kaneo/api/activity/t': [], '/kaneo/api/comment/t': [] }, async () => {
    assert.deepEqual(await load(), [])
    assert.equal(warnings.length, 0)
  })
  await withResponses({ '/kaneo/api/activity/t': unavailable(), '/kaneo/api/comment/t': [comment] }, async () => {
    assert.deepEqual((await load()).map(row => row.body), ['Результат'])
    assert.equal(warnings.length, 1)
  })
  await withResponses({ '/kaneo/api/activity/t': [{ ...comment, type: 'comment' }], '/kaneo/api/comment/t': unavailable() }, async () => {
    assert.deepEqual((await load()).map(row => row.body), ['Результат'])
    assert.equal(warnings.length, 2)
    assert.ok(!warnings.join('').includes(config.apiKey))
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
