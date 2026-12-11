import { assert, test } from 'orca/testing'
import { checkConnection, getTask, listProjects, listTasks, normalizeApiUrl, normalizeWebUrl, taskWebUrl } from './api'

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
      columns: [{ slug: 'qa', name: 'Проверка', tasks: [{ ...fixture, assigneeId: 'u', assigneeName: 'Ирина', labels: [{ name: 'QA' }] }] }],
      plannedTasks: [{ ...fixture, id: 'next', status: 'planned', userId: 'u' }],
      archivedTasks: [{ ...fixture, id: 'old', status: 'archived' }],
    }, pagination: { page: 1, totalPages: 1 },
  } }, async calls => {
    const tasks = await listTasks(config, 'p')
    assert.equal(calls.length, 1)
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

test('загружает все страницы доски и связанных задач без дубликатов', async () => {
  const page = (n: number, related: number, ids: string[], planned: string[]) => ({
    data: {id:'p', columns:[{name:'Проверка',tasks:ids.map(id=>({...fixture,id}))}],
      plannedTasks:planned.map(id=>({...fixture,id,status:'planned'})),archivedTasks:[]},
    pagination:{page:n,totalPages:2,relatedPage:related,relatedTotalPages:3}
  })
  await withResponses({
    '/kaneo/api/task/tasks/p?page=1&relatedPage=1':page(1,1,['a'],['x']),
    '/kaneo/api/task/tasks/p?page=2&relatedPage=2':page(2,2,['b'],['y']),
    '/kaneo/api/task/tasks/p?page=2&relatedPage=3':page(2,3,['b'],['z']),
  },async calls=>{
    assert.deepEqual((await listTasks(config,'p')).map(t=>t.id),['a','x','b','y','z'])
    assert.equal(calls.length,3)
  })
  await withResponses({
    '/kaneo/api/task/tasks/p?page=1&relatedPage=1':page(1,1,['a'],[]),
    '/kaneo/api/task/tasks/p?page=2&relatedPage=2':page(1,1,['a'],[]),
  },async ()=>{await assert.rejects(listTasks(config,'p'),/неожиданного формата/)})
})
