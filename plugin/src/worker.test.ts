import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as hostCli from './chat.ts'
import * as main from './worker.ts'

test('disconnect cancels a pending project lookup before the board request', async () => {
  const worker = await mountWorker(main, { host: mockHost() })
  const originalFetch = globalThis.fetch
  const config = { apiUrl: 'https://api.invalid', webUrl: 'https://web.invalid', apiKey: 'fixture-only' }
  let started!: () => void
  let resume!: () => void
  const lookup = new Promise<void>(resolve => { started = resolve })
  const pending = new Promise<void>(resolve => { resume = resolve })
  const paths: string[] = []
  try {
    globalThis.fetch = async input => {
      const path = new URL(String(input)).pathname
      paths.push(path)
      if (path === '/api/auth/get-session') return Response.json({ user: { id: 'me', name: 'Demo' } })
      if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Demo' }])
      if (path === '/api/project') {
        started()
        await pending
        return Response.json([{ id: 'p', workspaceId: 'w', name: 'Project', slug: 'APP' }])
      }
      return Response.json({ data: { id: 'p', columns: [], plannedTasks: [], archivedTasks: [] },
        pagination: { page: 1, totalPages: 1 } })
    }
    await worker.request('connect', config)
    const board = worker.request('tasks', { projectId: 'p' })
    await lookup
    await worker.request('disconnect')
    resume()
    await assert.rejects(board, /abort/i)
    assert.deepEqual(paths, ['/api/auth/get-session', '/api/auth/organization/list', '/api/project'])
  } finally {
    resume()
    globalThis.fetch = originalFetch
    await worker.deactivate()
  }
})

test('сохраняет ключ только в Secrets, не раскрывает его панели и сохраняет старое подключение при ошибке нового', async () => {
  const host = mockHost()
  const worker = await mountWorker(main, {host})
  const originalFetch = globalThis.fetch
  const key = 'fixture-token'
  const config = { apiUrl:'https://demo.invalid', webUrl:'https://demo.invalid', apiKey:key }
  try {
    let calls = 0
    globalThis.fetch = async (url, init) => {
      calls++
      assert.equal(String(url),'https://demo.invalid/api/auth/get-session')
      return new Response(JSON.stringify({user:{id:'demo',name:'Демо'}}),
        {status:new Headers(init?.headers).get('x-api-key') === key ? 200 : 401})
    }
    const result = await worker.request('connect', config)
    assert.equal(JSON.stringify(result).includes(key), false)
    assert.equal(JSON.stringify(host.data().storage).includes(key), false)
    assert.deepEqual(await worker.request('state'), result)
    await assert.rejects(worker.request('connect',{...config,apiKey:'other-key'}))
    assert.deepEqual(await worker.request('state'), result)
    await worker.request('disconnect')
    await assert.rejects(worker.request('projects'))
    assert.equal(calls,2)
  } finally {
    globalThis.fetch = originalFetch
    await worker.deactivate()
  }
})


test('scopes project links to an account, validates patterns and allows removal', async () => {
  const host = mockHost()
  const worker = await mountWorker({ default: orca => main.registerHandlers(orca, {
    ...hostCli, listOrcaProjects: async () => [{ id: 'repo:project', label: 'Project' }],
  }) }, { host })
  const originalFetch = globalThis.fetch
  let userId = 'demo'
  const config = { apiUrl: 'https://demo.invalid', webUrl: 'https://demo.invalid', apiKey: 'fixture-token' }
  const link = { kaneoId: 'p', orcaId: 'repo:project', pattern: 'feature/{id}' }
  try {
    globalThis.fetch = async url => {
      const path = new URL(String(url)).pathname
      if (path === '/api/auth/get-session') return Response.json({ user: { id: userId, name: 'Демо' } })
      if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Workspace' }])
      if (path === '/api/project') return Response.json([{ id: 'p', workspaceId: 'w', name: 'Project', slug: 'P' }])
      throw new Error('Unexpected request: ' + path)
    }
    await worker.request('connect', config)
    const { revision } = await worker.request('projectLinks')
    await assert.rejects(worker.request('saveProjectLink', { ...link, revision, pattern: '../{id}' }))
    await assert.rejects(worker.request('saveProjectLink', { ...link, revision, pattern: 'task/static' }))
    assert.deepEqual((await worker.request('saveProjectLink', { ...link, revision })).links, [link])
    const previousSecrets = host.data().secrets as Record<string, string>
    const linksKey = Object.keys(previousSecrets).find(key => key.startsWith('project-links-'))!
    const oldHost = mockHost({ secrets: {
      ...previousSecrets,
      [linksKey]: JSON.stringify([{ ...link, pattern: 'feature/<id>' }])
    } })
    const upgraded = await mountWorker(main, { host: oldHost })
    try {
      assert.deepEqual((await upgraded.request('projectLinks')).links, [link])
    } finally {
      await upgraded.deactivate()
    }
    userId = 'other'
    await worker.request('connect', config)
    assert.deepEqual((await worker.request('projectLinks')).links, [])
    userId = 'demo'
    await worker.request('connect', config)
    assert.deepEqual((await worker.request('projectLinks')).links, [link])
    await worker.request('removeProjectLink', { kaneoId: 'p', revision: (await worker.request('projectLinks')).revision })
    assert.deepEqual((await worker.request('projectLinks')).links, [])
  } finally {
    globalThis.fetch = originalFetch
    await worker.deactivate()
  }
})
