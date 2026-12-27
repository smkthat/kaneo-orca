import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca/worker'
import * as hostCli from './chat.ts'
import { registerHandlers } from './worker.ts'
import { revision } from './workflow-preferences.ts'

const project = { id: 'p', workspaceId: 'w', name: 'Board', slug: 'APP' }
const tree = { id: 'a', projectId: 'group', repoId: 'repo', hostId: 'local', path: '/test/a', branch: 'feat/APP-7' }
const workspace = { ...tree, projectId: 'repo', kind: 'worktree', name: 'A' }
const group = { id: 'group', displayName: 'Board', kind: 'git', sourceRepoIds: ['repo'] }
const config = { apiUrl: 'https://api.invalid', webUrl: 'https://demo.invalid', apiKey: 'fixture-only',
  connectionId: 'c', userId: 'me', account: 'Demo', projectId: 'p' }
const account = revision(config.apiUrl, 'me')
const links = JSON.stringify([{ kaneoId: 'p', orcaId: 'group', pattern: '' }])

async function until(check: () => boolean) {
  for (let i = 0; i < 80; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 3))
  }
  assert.ok(check())
}

async function setup(storage: Record<string, JsonValue> = {}, mapped = true) {
  const state = { opens: 0, denied: 0, branch: tree.branch, requests: [] as string[], focus: 'a' }
  const host = mockHost({ storage, secrets: {
    'connection-v1': JSON.stringify(config), ['project-links-' + account]: mapped ? links : '[]',
  }, results: {
    'workspace.readContext': () => ({ workspaceId: state.focus, branch: tree.branch, displayName: 'A', terminals: [] }),
    'workspace.list': { workspaces: [workspace], truncated: false },
    'project.list': { projects: [{ id: 'repo', name: 'Board', kind: 'git', path: '/test', hostId: 'local' }], truncated: false },
    'statusBar.update': { ok: true },
  } })
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method, 'GET')
    const path = new URL(String(input)).pathname
    state.requests.push(path)
    if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Demo' }])
    if (path === '/api/project') return Response.json([project])
    if (path.startsWith('/api/task/t')) {
      if (state.denied) return new Response(null, { status: state.denied })
      return Response.json({ id: path.slice(-2), projectId: 'p', number: Number(path.slice(-1)),
        status: 'todo', priority: 'high', title: 'Review' })
    }
    throw new Error('Unexpected request')
  }
  const worker = await mountWorker({ default: orca => registerHandlers(orca, {
    ...hostCli, localInventory: async () => ({ complete: true, trees: [{ ...tree, branch: state.branch }], projects: [group] }),
    listKnownWorktrees: async () => ({ truncated: false, trees: [tree] }),
  }, { open: async () => { state.opens++ }, deadline: 1200 }) }, { host })
  const last = () => host.callsOf('statusBar.update').at(-1) as { text?: string; icon?: string; visible?: boolean } | undefined
  async function command(name = 'kaneo.links') {
    const probes = () => worker.posts.filter(post => post.event === 'navigation.probe').length
    const before = probes()
    const done = worker.command(name)
    await until(() => probes() > before)
    const result = await worker.request('navigationReady', { connectionId: 'c' }, { panel: 'kaneo' })
    if (!result) throw new Error('Missing offer')
    const accepted = await worker.request('navigationAccept', { connectionId: 'c', id: result.id }, { panel: 'kaneo' })
    assert.equal(accepted.accepted, true)
    await done
    return result.target
  }
  return { state, worker, host, command, last, async close() {
    await worker.deactivate()
    globalThis.fetch = original
  } }
}

test('resolves a verified empty tree, guards explicit links and rechecks the primary at cold start', async () => {
  const first = await setup()
  let saved: Record<string, JsonValue>
  try {
    await until(() => first.last()?.icon === 'add')
    const target = await first.command()
    assert.equal(target.mode, 'search')
    assert.equal(target.branch, tree.branch)
    const link = { connectionId: 'c', focus: target.focus, revision: target.revision,
      kind: 'link' as const, taskId: 't7', projectId: 'p' }
    await first.worker.request('navigationEdit', link)
    await assert.rejects(first.worker.request('navigationEdit', link))
    assert.equal((await first.command()).mode, 'card')
    assert.equal((await first.command('kaneo.primary')).entries[0].key, 'APP-7')
    const ref = { ...tree, environment: 'local', id: revision(tree.id) }
    const current = await first.worker.request('linkedTasks', { tree: ref })
    await first.worker.request('linkExistingTree', { projectId: 'p', taskId: 't8', tree: ref, revision: current.revision })
    const list = await first.command()
    assert.equal(list.mode, 'list')
    assert.equal(list.entries.length, 2)
    const next = await first.worker.request('navigationEdit', { ...link, revision: list.revision, kind: 'primary', taskId: 't8' })
    assert.equal(next.entries.find(entry => entry.primary)?.key, 'APP-8')
    saved = first.host.data().storage as Record<string, JsonValue>
  } finally { await first.close() }
  const reopened = await setup(saved)
  try {
    await until(() => reopened.last()?.text === 'APP-8 +1')
    assert.deepEqual(reopened.state.requests.filter(path => path.includes('/task/')), ['/api/task/t8'])
    assert.equal(reopened.state.opens, 0)
    reopened.state.denied = 404
    await assert.rejects(reopened.worker.request('detail', { projectId: 'p', taskId: 't8' }))
    await until(() => reopened.last()?.icon === 'warning')
    assert.equal(reopened.last()?.text, 'Kaneo')
    reopened.state.denied = 403
    await reopened.worker.command('kaneo.primary')
    await until(() => reopened.last()?.text === 'Kaneo')
    assert.notEqual(reopened.last()?.icon, 'add')
    assert.equal(reopened.state.opens, 0)
    await reopened.worker.request('disconnect')
    await until(() => reopened.last()?.visible === false)
  } finally { await reopened.close() }
})

test('incomplete legacy coverage and an unmapped project cannot claim a verified zero', async () => {
  for (const mapped of [false, true]) {
    const app = await setup(mapped ? { 'trees-unmigrated': [] } : {}, mapped)
    try {
      const target = await app.command()
      assert.equal(target.mode, mapped ? 'migrate' : 'setup')
      assert.notEqual(app.last()?.icon, 'add')
      assert.equal(app.state.requests.some(path => path.includes('/task/')), false)
      app.state.focus = 'elsewhere'
      await assert.rejects(app.worker.request('navigationRefresh', { ...target, intent: 'links' }))
    } finally { await app.close() }
  }
})

test('a checkout on the same worktree invalidates confirmation of a branch suggestion', async () => {
  const app = await setup()
  try {
    const target = await app.command()
    app.state.branch = 'feat/APP-8'
    const { focus, connectionId, revision } = target
    await assert.rejects(app.worker.request('navigationEdit', {
      focus, connectionId, revision, projectId: 'p', taskId: 't7', kind: 'link',
    }))
    assert.equal((await app.command()).mode, 'search')
  } finally { await app.close() }
})
