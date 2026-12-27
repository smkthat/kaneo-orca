import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca/worker'
import * as hostCli from './chat.ts'
import { registerHandlers } from './worker.ts'
import { treeKey } from './tree-links.ts'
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

/** Mount a synthetic host, optionally hiding one API while retaining the manifest grants. */
async function setup({ storage = {}, mapped = true, collision = false, hold = false, missingMethod = '' }: {
  storage?: Record<string, JsonValue>; mapped?: boolean; collision?: boolean; hold?: boolean; missingMethod?: string
} = {}) {
  const state = {
    opens: 0, denied: 0, deniedTask: 't7', number: 7, branch: tree.branch, requests: [] as string[],
    hold, lostProject: false, duplicate: false, secondProject: false, release: undefined as (() => void) | undefined,
    focus: collision ? 'identity:key' : 'a', secondary: 8, delay: '',
  }
  async function pause(phase: string) {
    if (state.delay !== phase) return
    state.delay = ''
    await new Promise<void>(resolve => { state.release = resolve })
  }
  const host = mockHost({ storage, secrets: {
    'connection-v1': JSON.stringify(config), ['project-links-' + account]: mapped ? links : '[]',
  }, results: {
    'workspace.readContext': () => ({ workspaceId: state.focus, branch: tree.branch, displayName: 'A', terminals: [] }),
    'workspace.list': { workspaces: [{ ...workspace, id: state.focus }], truncated: false },
    'project.list': { projects: [{ id: 'repo', name: 'Board', kind: 'git', path: '/test', hostId: 'local' }], truncated: false },
    'statusBar.update': { ok: true },
  } })
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method, 'GET')
    const path = new URL(String(input)).pathname
    state.requests.push(path)
    if (path === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Demo' }])
    if (path === '/api/project') return Response.json(state.lostProject ? []
      : state.duplicate ? [{ ...project, slug: 'OTHER' }, project]
      : state.secondProject ? [project, { ...project, id: 'q', slug: 'HIDDEN' }] : [project])
    if (path === '/api/task/tasks/q' && state.secondProject) return Response.json({
      data: { id: 'q', columns: [], archivedTasks: [], plannedTasks: [
        { id: 't9', projectId: 'q', title: 'Review', status: 'planned', number: 9, priority: 'high' },
      ] }, pagination: { page: 1, totalPages: 1 },
    })
    if (path === '/api/task/tasks/p') {
      const number = state.secondary
      await pause('board')
      return Response.json({
        data: { id: 'p', columns: [], archivedTasks: [], plannedTasks: [
          { id: 't8', projectId: 'p', title: 'Review', status: 'planned', number, priority: 'high' },
        ] }, pagination: { page: 1, totalPages: 1 },
      })
    }
    if (path.startsWith('/api/task/t')) {
      if (state.denied && path.endsWith(state.deniedTask)) return new Response(null, { status: state.denied })
      if (state.hold) {
        state.hold = false
        await new Promise<void>(resolve => { state.release = resolve })
      }
      return Response.json({ id: path.slice(-2), projectId: path.endsWith('t9') ? 'q' : 'p',
        number: path.endsWith('t7') ? state.number : path.endsWith('t8') ? state.secondary : Number(path.slice(-1)),
        status: 'todo', priority: 'high', title: 'Review' })
    }
    throw new Error('Unexpected request')
  }
  const worker = await mountWorker({ default: orca => registerHandlers({
    ...orca, host: { ...orca.host, has: method => method !== missingMethod && orca.host.has(method) },
  }, {
    ...hostCli, localInventory: async () => ({ complete: true, trees: [
      ...(collision ? [{ ...tree, identity: { key: 'other' }, hostId: 'remote', branch: 'feat/APP-42' }] : []),
      { ...tree, identity: { key: 'key' }, branch: state.branch },
    ], projects: [group] }),
    listKnownWorktrees: async () => {
      await pause('inventory')
      return { truncated: false, trees: [tree, { ...tree, id: 'legacy' }] }
    },
    supportsChatSend: async () => true,
    listChatGroups: async () => [],
    listWorktreeOptions: async () => ({ targets: [], parents: [], agents: [] }),
    sendChat: async () => { throw new Error('Unexpected delivery') },
    createOrcaWorktree: async () => { throw new Error('Unexpected creation') },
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

test('commands still reach the panel without the status bar API', async () => {
  const app = await setup({ missingMethod: 'statusBar.update' })
  try {
    assert.equal((await app.command()).mode, 'search')
    assert.equal(app.state.opens, 1)
    assert.equal(app.host.callsOf('statusBar.update').length, 0)
  } finally { await app.close() }
})

test('an incomplete workspace API leaves manual selection available without opening the panel', async () => {
  const app = await setup({ missingMethod: 'workspace.list' })
  try {
    app.state.secondProject = true
    await app.worker.request('projects')
    assert.equal((await app.worker.request('workspaceContext')).tree, null)
    assert.match(String(await app.worker.command('kaneo.primary')), /вручную/)
    await app.worker.request('selectProject', { projectId: 'q' })
    assert.equal((await app.worker.request('state')).projectId, 'q')
    assert.equal((await app.worker.request('workspaceContext')).manualProjectId, 'q')
    assert.equal(app.host.callsOf('workspace.readContext').length, 0)
    assert.equal(app.host.callsOf('workspace.list').length, 0)
    assert.equal(app.state.opens, 0)
  } finally { await app.close() }
})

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
  const reopened = await setup({ storage: saved })
  try {
    await until(() => reopened.last()?.text === 'APP-8 +1')
    assert.deepEqual(reopened.state.requests.filter(path => path.includes('/task/')), ['/api/task/t8'])
    assert.equal(reopened.state.opens, 0)
    reopened.state.deniedTask = 't8'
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
    const app = await setup({ storage: mapped ? { 'trees-unmigrated': [] } : {}, mapped })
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

test('an unidentified legacy key allows explicit search only after checking the mapped board', async () => {
  const foreign = treeKey(revision('other'), 'p', 't8')
  const app = await setup({ storage: { [foreign]: [{ id: 'a', environment: 'local', branch: 'other' }] } })
  try {
    const first = await app.command()
    assert.equal(first.mode, 'migrate')
    const task = { projectId: 'p', taskId: 't8', kind: 'link' as const }
    await assert.rejects(app.worker.request('navigationEdit', { ...first, ...task }))
    await app.worker.request('tasks', { projectId: 'p' })
    const next = await app.worker.request('navigationRefresh', { ...first, intent: 'links' })
    assert.equal(next.mode, 'search')
    assert.ok(next.warning)
    assert.deepEqual(next.entries, [])
    assert.equal((await app.worker.request('linkedTasks', { tree: next.tree })).complete, false)
    assert.notEqual(app.last()?.icon, 'add')
    const linked = await app.worker.request('navigationEdit', { ...next, ...task })
    assert.equal(linked.entries[0].key, 'APP-8')
    assert.ok(linked.warning)
    assert.notEqual(app.last()?.icon, 'add')
    assert.deepEqual(app.host.data().storage?.[foreign], [{ id: 'a', environment: 'local', branch: 'other' }])
  } finally { await app.close() }
})

for (const project of ['p', 'q']) test('keeps verified search and filtering after importing ' + project + ' first', async () => {
  const app = await setup({ storage: {
    [treeKey(account, 'q', 't9')]: [{ id: 'absent', environment: 'local', branch: 'old' }],
  } })
  try {
    app.state.secondProject = true
    await app.worker.request('projects')
    const first = await app.command()
    assert.equal(first.mode, 'migrate')
    await app.worker.request('tasks', { projectId: project })
    await app.worker.request('tasks', { projectId: project === 'p' ? 'q' : 'p' })
    const target = await app.worker.request('navigationRefresh', { ...first, intent: 'links' })
    assert.equal(target.mode, 'search')
    assert.ok(target.warning)
    assert.equal((await app.worker.request('linkedTasks', { tree: first.tree })).complete, false)
    const checked = await app.worker.request('linkedTasks', { tree: first.tree, projectId: 'p' })
    assert.equal(checked.complete, false)
    assert.equal(checked.checkedProject, 'p')
    assert.equal((await app.worker.request('linkedTasks', { tree: first.tree, projectId: 'q' })).checkedProject, undefined)
    assert.notEqual(app.last()?.icon, 'add')
  } finally { await app.close() }
})

test('a pending creation still blocks branch search after a successful import with unknown records', async () => {
  const app = await setup({ storage: {
    'trees-unmigrated': [],
    ['pending-link-' + account + '-attempt']: {
      task: revision('p', 't8'), target: revision('local', 'local', tree.projectId), tree: '0'.repeat(64),
    },
  } })
  try {
    await app.worker.request('tasks', { projectId: 'p' })
    const target = await app.command()
    assert.equal(target.mode, 'migrate')
    assert.equal((await app.worker.request('linkedTasks', { tree: target.tree, projectId: 'p' })).checkedProject, undefined)
    await assert.rejects(app.worker.request('navigationEdit', {
      ...target, projectId: 'p', taskId: 't8', kind: 'link',
    }))
    assert.notEqual(app.last()?.icon, 'add')
  } finally { await app.close() }
})

test('a fresh detail reading a renumbered primary replaces the stale status key', async () => {
  const app = await setup()
  try {
    const { connectionId, focus, revision } = await app.command()
    const task = { projectId: 'p', taskId: 't7' }
    await app.worker.request('navigationEdit', { connectionId, focus, revision, kind: 'link', ...task })
    await until(() => app.last()?.text === 'APP-7')
    app.state.number = 88
    assert.equal((await app.worker.request('detail', task)).task.key, 'APP-88')
    await until(() => app.last()?.text === 'APP-88')
  } finally { await app.close() }
})

test('a denied task summary clears the verified key on reads and before either delivery', async () => {
  for (const method of ['linkedWork', 'treeChoices', 'sendChat', 'createWorktree'] as const) {
    const app = await setup()
    try {
      const { connectionId, focus, revision } = await app.command()
      const task = { projectId: 'p', taskId: 't7' }
      await app.worker.request('navigationEdit', { connectionId, focus, revision, kind: 'link', ...task })
      await until(() => app.last()?.text === 'APP-7')
      app.state.denied = 403
      const input = {
        ...task, connectionId, expectedKey: 'APP-7', expectedUrl: '', excerpt: '', orcaProjectId: 'group',
      }
      const attempt = method === 'sendChat'
        ? app.worker.request(method, { ...input, instruction: 'Review', chatId: 'chat' })
        : method === 'createWorktree'
          ? app.worker.request(method, {
              ...input, environment: 'local', setupId: 'ready', name: 'Test', branch: 'test', base: '',
              parent: '', note: '', setup: 'skip', source: '', agent: '', surface: '', model: '', effort: '',
              prompt: '', includeTask: false, activate: true,
            })
          : app.worker.request(method, task)
      await assert.rejects(attempt, /403/)
      await until(() => app.last()?.icon === 'warning')
      assert.equal(app.last()?.text, 'Kaneo')
    } finally { await app.close() }
  }
})

test('an incomplete import permits verified links without advertising an empty tree', async () => {
  const first = await setup()
  let storage: Record<string, JsonValue>
  try {
    const { connectionId, focus, revision } = await first.command()
    await first.worker.request('navigationEdit', {
      connectionId, focus, revision, kind: 'link', projectId: 'p', taskId: 't7',
    })
    storage = first.host.data().storage as Record<string, JsonValue>
  } finally { await first.close() }
  const legacy = treeKey(account, 'q', 't9')
  const app = await setup({ storage: { ...storage, [legacy]: [{ id: 'foreign', environment: 'paired', branch: 'feat' }] } })
  try {
    const list = await app.command()
    assert.equal(list.mode, 'list')
    assert.ok(list.warning)
    assert.equal(list.entries[0].key, 'APP-7')
    assert.equal((await app.command('kaneo.primary')).mode, 'card')
    await until(() => app.last()?.icon === 'warning')
  } finally { await app.close() }
})

test('a checkout on the same worktree invalidates confirmation of a branch suggestion', async () => {
  const app = await setup({ collision: true })
  try {
    const target = await app.command()
    assert.equal(target.branch, tree.branch)
    app.state.branch = 'feat/APP-8'
    const { focus, connectionId, revision } = target
    await assert.rejects(app.worker.request('navigationEdit', {
      focus, connectionId, revision, projectId: 'p', taskId: 't7', kind: 'link',
    }))
    assert.equal((await app.command()).mode, 'search')
  } finally { await app.close() }
})

async function pair(app: Awaited<ReturnType<typeof setup>>) {
  const { tree, focus, connectionId, revision } = await app.command()
  const linked = await app.worker.request('navigationEdit', {
    focus, connectionId, revision, projectId: 'p', taskId: 't7', kind: 'link',
  })
  await app.worker.request('linkExistingTree', { projectId: 'p', taskId: 't8', tree, revision: linked.revision })
  const list = await app.command()
  await until(() => app.last()?.text === 'APP-7 +1')
  return { focus, connectionId, revision: list.revision }
}

for (const phase of ['board', 'inventory']) for (const action of ['board', 'manual link']) {
  test('a late ' + phase + ' cannot undo a newer ' + action + ' key in another panel', async () => {
    const first = await setup()
    let storage: Record<string, JsonValue>
    try {
      await pair(first)
      storage = first.host.data().storage as Record<string, JsonValue>
    } finally { await first.close() }
    storage[treeKey(account, 'p', 't8')] = [{ id: 'legacy', environment: 'local', branch: 'old' }]
    const app = await setup({ storage })
    try {
      const key = async () => (await app.command()).entries.find(row => row.taskId === 't8')?.key
      assert.equal(await key(), 'APP-8')
      app.state.delay = phase
      const older = app.worker.request('tasks', { projectId: 'p' })
      await until(() => !!app.state.release)
      app.state.secondary = 18
      if (action === 'board') await app.worker.request('tasks', { projectId: 'p' })
      else {
        const { tree, revision } = await app.command()
        await app.worker.request('linkExistingTree', { projectId: 'p', taskId: 't8', tree, revision })
      }
      assert.equal(await key(), 'APP-18')
      app.state.release?.()
      await older
      assert.equal(await key(), 'APP-18')
    } finally {
      app.state.release?.()
      await app.close()
    }
  })
}

test('a missing primary clears the status and still permits promotion of an accessible sibling', async () => {
  for (const denied of [403, 404]) {
    const app = await setup()
    try {
      const current = await pair(app)
      app.state.denied = denied
      if (denied === 403) await app.worker.request('tasks', { projectId: 'p' })
      else await app.worker.request('navigationRefresh', { ...current, intent: 'links' })
      await until(() => app.last()?.icon === 'warning')
      assert.equal(app.last()?.text, 'Kaneo')
      const target = await app.command()
      assert.equal(target.mode, 'list')
      assert.ok(target.warning)
      assert.deepEqual(target.entries.map(row => row.taskId), ['t8'])
      await app.worker.request('navigationEdit', { ...current, projectId: 'p', taskId: 't8', kind: 'primary' })
      await until(() => app.last()?.text === 'APP-8 +1')
    } finally { await app.close() }
  }
})

for (const reason of ['access', 'mapping']) test('cancel a delayed acknowledgement on loss of ' + reason, async () => {
  const app = await setup()
  try {
    await pair(app)
    const probes = () => app.worker.posts.filter(row => row.event === 'navigation.probe').length
    const before = probes()
    const done = app.worker.command('kaneo.links')
    await until(() => probes() > before)
    const offer = await app.worker.request('navigationReady', { connectionId: 'c' }, { panel: 'kaneo' })
    app.state.hold = true
    const result = app.worker.request('navigationAccept', { connectionId: 'c', id: offer!.id }, { panel: 'kaneo' })
    await until(() => !!app.state.release)
    if (reason === 'access') {
      app.state.denied = 403
      await assert.rejects(app.worker.request('detail', { projectId: 'p', taskId: 't7' }))
      await until(() => app.last()?.icon === 'warning')
    } else {
      const pairs = await app.worker.request('projectLinks')
      await app.worker.request('removeProjectLink', { kaneoId: 'p', revision: pairs.revision })
    }
    app.state.release!()
    assert.equal((await result).accepted, false)
    await done
    if (reason === 'access') assert.equal(app.last()?.icon, 'warning')
  } finally { app.state.release?.(); await app.close() }
})

test('a later empty catalog invalidates a verified zero and an outstanding cold-start task read', async () => {
  const app = await setup()
  let saved: Record<string, JsonValue>
  try {
    await until(() => app.last()?.icon === 'add')
    app.state.lostProject = true
    await app.worker.request('projects')
    await until(() => app.last()?.icon === 'warning')
    app.state.lostProject = false
    await pair(app)
    saved = app.host.data().storage as Record<string, JsonValue>
  } finally { await app.close() }
  const cold = await setup({ storage: saved, hold: true })
  try {
    await until(() => !!cold.state.release)
    cold.state.lostProject = true
    await cold.worker.request('projects')
    cold.state.release!()
    await until(() => cold.last()?.icon === 'warning')
    assert.equal(cold.last()?.text, 'Kaneo')
  } finally { cold.state.release?.(); await cold.close() }
})

test('duplicate project IDs cannot supply a different task key for the primary', async () => {
  const app = await setup()
  try {
    await pair(app)
    app.state.duplicate = true
    await app.worker.request('projects')
    await until(() => app.last()?.icon === 'warning')
    await app.worker.command('kaneo.primary')
    await until(() => app.last()?.icon === 'warning')
    assert.equal(app.last()?.text, 'Kaneo')
  } finally { await app.close() }
})

test('a revoked project cannot hide a visible sibling or trigger migration of an already covered index', async () => {
  for (const hiddenPrimary of [false, true]) {
    const app = await setup()
    try {
      app.state.secondProject = true
      const { tree, connectionId, focus, revision } = await app.command()
      const linked = await app.worker.request('navigationEdit', {
        focus, connectionId, revision, projectId: 'p', taskId: 't8', kind: 'link',
      })
      await app.worker.request('linkExistingTree', { projectId: 'q', taskId: 't9', tree, revision: linked.revision })
      const before = await app.command()
      if (hiddenPrimary) await app.worker.request('navigationEdit', {
        focus, connectionId, revision: before.revision, projectId: 'q', taskId: 't9', kind: 'primary',
      })
      await until(() => app.last()?.text === (hiddenPrimary ? 'HIDDEN-9 +1' : 'APP-8 +1'))
      app.state.secondProject = false
      app.state.requests.length = 0
      await app.worker.request('projects')
      const available = await app.command()
      assert.equal(available.mode, 'list')
      assert.ok(available.warning)
      assert.equal(available.entries.length, 1)
      assert.equal(available.entries[0].taskId, 't8')
      assert.equal(available.entries[0].primary, !hiddenPrimary)
      await app.worker.request('tasks', { projectId: 'p' })
      const current = { connectionId, focus: available.focus, revision: available.revision }
      const refreshed = await app.worker.request('navigationRefresh', { ...current, intent: 'links' })
      assert.equal(refreshed.mode, 'list')
      assert.ok(!JSON.stringify(refreshed).match(/HIDDEN-9|"q"|"t9"/))
      if (hiddenPrimary) await app.worker.request('navigationEdit', {
        ...current, projectId: 'p', taskId: 't8', kind: 'primary',
      })
      const primary = await app.command('kaneo.primary')
      assert.equal(primary.mode, 'card')
      assert.equal(primary.entries[0].key, 'APP-8')
      assert.ok(!app.state.requests.includes('/api/task/t9'))
      assert.notEqual(app.last()?.icon, 'add')
      assert.ok(!app.last()?.text?.includes('+1'))
    } finally { await app.close() }
  }
})
