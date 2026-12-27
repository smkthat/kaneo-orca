import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { registerHandlers } from './worker.ts'
import * as hostCli from './chat.ts'
import { identifyLocal, resolveProject } from './workspace-context.ts'

const repo = { id: 'repo', name: 'Board', hostId: 'local', kind: 'git' as const, path: '/repo' }
const workspace = { id: 'identity:a', projectId: 'repo', hostId: 'local', name: 'A', path: '/repo/a', kind: 'worktree' as const, branch: 'main' }
const tree = { id: 'tree-a', projectId: 'group', repoId: 'repo', path: '/repo/a', hostId: 'local', identity: { key: 'a' } }
const group = { id: 'group', displayName: 'Board', kind: 'git', sourceRepoIds: ['repo'] }
const inventory = { trees: [tree], projects: [group], complete: true }
const project = { id: 'p', workspaceId: 'w', name: 'Board', slug: 'APP', workspaceName: 'Example' }
const link = { kaneoId: 'p', orcaId: 'group', pattern: '' }
const config = { apiUrl: 'https://api.invalid', webUrl: 'https://web.invalid', apiKey: 'fixture-only' }

test('joins the local host repository to the CLI project without guessing from a branch', () => {
  const found = identifyLocal(workspace.id, [workspace], [repo], inventory)
  assert.deepEqual(found, { id: 'tree-a', environment: 'local', hostId: 'local', projectId: 'group' })
  for (const invalid of [
    { ...workspace, hostId: 'ssh:peer' }, { ...workspace, projectId: 'missing' },
    { ...workspace, kind: 'folder' as const }, { ...workspace, path: '/other' },
  ]) assert.equal(identifyLocal(workspace.id, [invalid], [repo], inventory), null)
  assert.equal(identifyLocal(workspace.id, [workspace, { ...workspace, hostId: 'ssh:peer' }], [repo], inventory), null)
  assert.equal(identifyLocal(workspace.id, [workspace], [repo], { ...inventory, complete: false }), null)
  assert.equal(identifyLocal(workspace.id, [workspace], [repo], { ...inventory, trees: [{ ...tree, identity: { key: 'b' } }] }), null)
})

test('only proposes exact unique names and never replaces an existing mapping', () => {
  const snapshot = { projectId: 'group', projects: [project], groups: [group], links: [], complete: true }
  assert.deepEqual(resolveProject(snapshot), { kind: 'proposal', ...linkIds() })
  assert.equal(resolveProject({ ...snapshot, complete: false }).kind, 'none')
  assert.equal(resolveProject({ ...snapshot, projects: [project, { ...project, id: 'p2' }] }).kind, 'ambiguous')
  assert.equal(resolveProject({ ...snapshot, groups: [group, { ...group, id: 'g2' }] }).kind, 'ambiguous')
  assert.equal(resolveProject({ ...snapshot, links: [{ ...link, orcaId: 'gone' }] }).kind, 'none')
  assert.equal(resolveProject({ ...snapshot, links: [link, { ...link, kaneoId: 'p2' }] }).kind, 'ambiguous')
  assert.equal(resolveProject({ ...snapshot, links: [link, { ...link, orcaId: 'group2' }] }).kind, 'ambiguous')
  const duplicate = { ...project, workspaceId: 'other', name: 'Renamed' }
  assert.equal(resolveProject({ ...snapshot, projects: [project, duplicate], links: [link] }).kind, 'ambiguous')
  assert.equal(resolveProject({ ...snapshot, projects: [project, duplicate] }).kind, 'ambiguous')
  assert.equal(resolveProject({ ...snapshot, projects: [{ ...project, name: 'Renamed' }], links: [link] }).kind, 'confirmed')
})

function linkIds() {
  return { kaneoId: link.kaneoId, orcaId: link.orcaId }
}

/** Mount an isolated worker with different host and CLI project IDs. */
async function fixture() {
  const context = { workspaceId: workspace.id, displayName: 'A', branch: 'main', terminals: [] }
  const state = { user: 'me', local: true, partial: false, projects: [project], inventory: async () => inventory }
  const host = mockHost({ results: {
    'workspace.readContext': () => context,
    'workspace.list': { workspaces: [workspace], truncated: false },
    'project.list': { projects: [repo], truncated: false },
  } })
  const worker = await mountWorker({ default: orca => registerHandlers(orca, {
    ...hostCli,
    listWorktreeEnvironments: async () => [{ id: 'local', label: 'Local' }, { id: 'remote', label: 'Remote' }],
    listOrcaProjects: async env => env !== 'local' || state.local ? [{ id: group.id, label: env }] : [],
    localInventory: () => state.inventory(),
  }) }, { host })
  const original = globalThis.fetch
  globalThis.fetch = async input => {
    const url = new URL(String(input))
    if (url.pathname === '/api/auth/get-session') return Response.json({ user: { id: state.user, name: 'Demo' } })
    if (url.pathname === '/api/auth/organization/list') return Response.json([{ id: 'w', name: 'Example' },
      ...(state.partial ? [{ id: 'denied', name: 'Denied' }] : [])])
    if (url.searchParams.get('workspaceId') === 'denied') return new Response(null, { status: 403 })
    if (url.pathname === '/api/project') return Response.json(state.projects)
    if (url.pathname === '/api/github-integration/project/p') return Response.json({ branchPattern: 'gh/{number}' })
    throw new Error('Unexpected request')
  }
  await worker.request('connect', config)
  return { state, context, worker, host, async close() { globalThis.fetch = original; await worker.deactivate() } }
}

test('rechecks proposals, preserves integration branch patterns and rejects a stale second panel', async () => {
  const { worker, state, close } = await fixture()
  try {
    const first = await worker.request('workspaceContext')
    assert.equal(first.match.kind, 'proposal')
    const stale = await worker.request('projectLinks')
    const confirm = { revision: first.revision, ...linkIds(), action: 'confirm' as const }
    state.partial = true
    await assert.rejects(worker.request('workspaceChoice', confirm))
    assert.equal((await worker.request('workspaceContext')).match.kind, 'none')
    state.partial = false
    await worker.request('projects')
    const snap = await worker.request('workspaceContext')
    await worker.request('workspaceChoice', { ...confirm, revision: snap.revision })
    assert.equal((await worker.request('workspaceContext')).match.kind, 'confirmed')
    assert.deepEqual((await worker.request('projectLinks')).links, [link])
    await assert.rejects(worker.request('removeProjectLink', { kaneoId: 'p', revision: stale.revision }))
    assert.deepEqual(await worker.request('branchPattern', { projectId: 'p' }), { pattern: 'gh/{number}' })
  } finally { await close() }
})

test('persists pin and follow preferences across reconnect and rejects stale revisions', async () => {
  const { worker, close } = await fixture()
  try {
    const first = await worker.request('workflowPreferences')
    assert.equal(first.mode, 'ask')
    const pinned = await worker.request('updateWorkflow', { revision: first.revision, change: { kind: 'pin', projectId: 'p' } })
    await assert.rejects(worker.request('updateWorkflow', { revision: first.revision, change: { kind: 'mode', mode: 'stay' } }))
    const custom = await worker.request('updateWorkflow', { revision: pinned.revision,
      change: { kind: 'override', projectId: 'p', mode: 'follow' } })
    await worker.request('disconnect')
    await worker.request('connect', config)
    const restored = await worker.request('workflowPreferences')
    assert.equal(restored.pin, 'p')
    assert.equal(restored.overrides.p, 'follow')
    assert.ok(restored.revision !== custom.revision)
    await assert.rejects(worker.request('updateWorkflow', { revision: custom.revision, change: { kind: 'pin', projectId: '' } }))
    const inherited = await worker.request('updateWorkflow', { revision: restored.revision,
      change: { kind: 'override', projectId: 'p', mode: 'inherit' } })
    assert.deepEqual(inherited.overrides, {})
  } finally { await close() }
})

test('hiding a suggestion is separate from changing the follow policy', async () => {
  const { worker, close } = await fixture()
  try {
    const focus = await worker.request('workspaceContext')
    await worker.request('workspaceChoice', { revision: focus.revision, ...linkIds(), action: 'hide' })
    assert.equal((await worker.request('workspaceContext')).match.kind, 'none')
    const prefs = await worker.request('workflowPreferences')
    assert.equal(prefs.mode, 'ask')
    assert.deepEqual(prefs.dismissed, [linkIds()])
    await worker.request('updateWorkflow', { revision: prefs.revision, change: { kind: 'reset', ...linkIds() } })
    const again = await worker.request('workspaceContext')
    assert.equal(again.match.kind, 'proposal')
    await worker.request('workspaceChoice', { revision: again.revision, ...linkIds(), action: 'dismiss' })
    assert.equal((await worker.request('workspaceContext')).match.kind, 'none')
    assert.deepEqual((await worker.request('workflowPreferences')).dismissed, [])
  } finally { await close() }
})

test('ignores terminal changes and rejects the first A after focus changes A to B to A', async () => {
  const { worker, context, state, close } = await fixture()
  try {
    await worker.emit('workspace.changed', { context })
    const initial = await worker.request('workspaceContext')
    const count = worker.posts.length
    await worker.emit('workspace.changed', { context: { ...context, terminals: [{ id: 't' }] } })
    assert.equal(worker.posts.length, count)
    let resume!: () => void
    let ready!: () => void
    const started = new Promise<void>(resolve => { ready = resolve })
    const waiting = new Promise<void>(resolve => { resume = resolve })
    state.inventory = async () => { ready(); await waiting; return inventory }
    const late = worker.request('workspaceContext')
    await started
    await worker.emit('workspace.changed', { context: { ...context, workspaceId: 'identity:b' } })
    await worker.emit('workspace.changed', { context })
    resume()
    await assert.rejects(late)
    const last = await worker.request('workspaceContext')
    assert.ok(last.focusEpoch > initial.focusEpoch)
    assert.ok(last.revision !== initial.revision)
  } finally { await close() }
})

test('only accepts complete CLI catalogs even when a host or duplicate is omitted', () => {
  const result = { projects: [group] }
  assert.equal(hostCli.completeProjectCatalog({ ok: true, result }), true)
  for (const patch of [
    { totalCount: 2 }, { truncated: true }, { hostScope: { omittedHostIds: ['ssh:other'] } },
    { projects: [group, group] }, { projects: [group, null] },
  ]) assert.equal(hostCli.completeProjectCatalog({ ok: true, result: { ...result, ...patch } }), false)
})

test('isolates preferences by server and account and keeps the last manual board apart from a pin', async () => {
  const { worker, state, host, close } = await fixture()
  try {
    state.projects.push({ ...project, id: 'q', name: 'Other' })
    await worker.request('selectProject', { projectId: 'p' })
    const { revision } = await worker.request('workflowPreferences')
    await worker.request('updateWorkflow', { revision, change: { kind: 'pin', projectId: 'q' } })
    assert.equal((await worker.request('state')).projectId, 'p')
    const snap = await worker.request('workspaceContext')
    await worker.request('workspaceChoice', { revision: snap.revision, ...linkIds(), action: 'confirm' })
    const secrets = host.data().secrets as Record<string, string>
    const legacy = Object.keys(secrets).find(key => key.startsWith('project-links-'))!
    assert.deepEqual(JSON.parse(secrets[legacy]), [link])
    const next = await worker.request('projectLinks')
    await worker.request('connect', { ...config, apiUrl: 'https://other.invalid' })
    assert.equal((await worker.request('workflowPreferences')).pin, '')
    state.user = 'another'
    await worker.request('connect', config)
    assert.equal((await worker.request('workflowPreferences')).pin, '')
    state.user = 'me'
    await worker.request('connect', config)
    assert.equal((await worker.request('workflowPreferences')).pin, 'q')
    await assert.rejects(worker.request('removeProjectLink', { revision: next.revision, kaneoId: 'p' }))
    assert.deepEqual(await worker.request('branchPattern', { projectId: 'p' }), { pattern: 'gh/{number}' })
    const saved = await worker.request('projectLinks')
    await worker.request('removeProjectLink', { revision: saved.revision, kaneoId: 'p' })
    assert.equal((await worker.request('workspaceContext')).match.kind, 'proposal')
  } finally { await close() }
})

test('only locally listed projects can be mapped even when a paired environment reuses an ID', async () => {
  const { worker, state, close } = await fixture()
  try {
    assert.deepEqual((await worker.request('orcaProjects')).projects, [{ id: 'group', label: 'local' }])
    const { revision } = await worker.request('projectLinks')
    state.local = false
    assert.deepEqual((await worker.request('orcaProjects')).projects, [])
    await assert.rejects(worker.request('saveProjectLink', { ...link, revision }))
    state.local = true
    assert.equal((await worker.request('workspaceContext')).match.kind, 'proposal')
  } finally { await close() }
})

test('a late event invalidates reads without ending the last verified manual selection', async () => {
  const { worker, context, close } = await fixture()
  try {
    const initial = await worker.request('workspaceContext')
    await worker.emit('workspace.changed', { context: { ...context, workspaceId: 'stale' } })
    const stillHere = await worker.request('workspaceContext')
    assert.ok(stillHere.focusEpoch > initial.focusEpoch)
    assert.equal(stillHere.selectionEpoch, initial.selectionEpoch)
    context.workspaceId = 'identity:b'
    await worker.emit('workspace.changed', { context })
    const next = await worker.request('workspaceContext')
    assert.ok(next.selectionEpoch > initial.selectionEpoch)
  } finally { await close() }
})

test('retains the manual board when a panel reopens until a different workspace is verified', async () => {
  const { worker, state, context, close } = await fixture()
  try {
    state.projects.push({ ...project, id: 'q', name: 'Other' })
    await worker.request('workspaceContext')
    await worker.request('selectProject', { projectId: 'q' })
    assert.equal((await worker.request('state')).projectId, 'q')
    assert.equal((await worker.request('workspaceContext')).manualProjectId, 'q')
    await worker.emit('workspace.changed', { context: { ...context, workspaceId: 'stale' } })
    assert.equal((await worker.request('workspaceContext')).manualProjectId, 'q')
    context.workspaceId = 'identity:b'
    await worker.emit('workspace.changed', { context })
    assert.equal((await worker.request('workspaceContext')).manualProjectId, '')
    assert.equal((await worker.request('state')).projectId, 'q')
  } finally { await close() }
})

test('retains the saved pin, links and integration pattern after a worker restart without workspace access', async () => {
  const { worker, host, close } = await fixture()
  try {
    const { revision } = await worker.request('workflowPreferences')
    await worker.request('updateWorkflow', { revision, change: { kind: 'pin', projectId: 'p' } })
    const snap = await worker.request('workspaceContext')
    await worker.request('workspaceChoice', { revision: snap.revision, ...linkIds(), action: 'confirm' })
    const saved = host.data()
    const basic = mockHost({
      capabilities: ['secrets:own', 'storage:own'],
      storage: saved.storage as Record<string, import('orca').JsonValue>,
      secrets: saved.secrets as Record<string, string>,
    })
    let enumerated = false
    const reopened = await mountWorker({ default: orca => registerHandlers(orca, {
      ...hostCli, localInventory: async () => { enumerated = true; return inventory },
    }) }, { host: basic })
    try {
      assert.equal((await reopened.request('workflowPreferences')).pin, 'p')
      assert.deepEqual((await reopened.request('projectLinks')).links, [link])
      assert.deepEqual(await reopened.request('branchPattern', { projectId: 'p' }), { pattern: 'gh/{number}' })
      assert.equal((await reopened.request('workspaceContext')).tree, null)
      assert.equal(enumerated, false)
      assert.equal(basic.callsOf('workspace.readContext').length, 0)
    } finally { await reopened.deactivate() }
  } finally { await close() }
})

for (const returnToA of [false, true]) {
  test('cancels the first A when concurrent reads precede events for ' + (returnToA ? 'A to B to A' : 'A to B'), async () => {
    const { worker, state, context, close } = await fixture()
    try {
      const initial = await worker.request('workspaceContext')
      const firstPost = worker.posts.length
      let resume!: () => void
      let ready!: () => void
      const started = new Promise<void>(resolve => { ready = resolve })
      const waiting = new Promise<void>(resolve => { resume = resolve })
      state.inventory = async () => { ready(); await waiting; return inventory }
      const late = worker.request('workspaceContext')
      await started
      state.inventory = async () => inventory
      context.workspaceId = 'identity:b'
      const second = await worker.request('workspaceContext')
      await worker.emit('workspace.changed', { context })
      if (returnToA) {
        context.workspaceId = workspace.id
        const final = await worker.request('workspaceContext')
        await worker.emit('workspace.changed', { context })
        assert.ok(final.tree)
        assert.ok(final.selectionEpoch > second.selectionEpoch)
      }
      resume()
      await assert.rejects(late)
      assert.equal(second.tree, null)
      assert.ok(second.focusEpoch > initial.focusEpoch)
      assert.ok(second.selectionEpoch > initial.selectionEpoch)
      assert.equal(worker.posts.slice(firstPost).filter(post => post.event === 'workflow.changed').length, returnToA ? 2 : 1)
    } finally { await close() }
  })
}
