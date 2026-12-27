import { assert, test } from 'orca/testing'
import type { JsonValue } from 'orca/worker'
import { revision } from './workflow-preferences.ts'
import {
  attach, detach, loadIndex, saveIndex, findLinks, promote, reverseLinks, treeKey, migrateBoard, legacyCovered,
  labelTask, savedTaskKey,
} from './tree-links.ts'

/** Enforce the Desktop limits using the host's indented file representation. */
function fixture() {
  const values = new Map<string, JsonValue>()
  const limits = { bytes: 5242880, item: 262144, keys: 1024, interrupt: false }
  const storage = {
    keys: async () => [...values.keys()],
    get: async (key: string) => values.get(key) ?? null,
    delete: async (key: string) => { values.delete(key) },
    async set(key: string, value: JsonValue) {
      if (limits.interrupt && !key.includes('-part-')) throw new Error('interrupted')
      if (Buffer.byteLength(JSON.stringify(value)) > limits.item) throw new Error('item')
      if (!values.has(key) && values.size >= limits.keys) throw new Error('keys')
      const next = Object.fromEntries(values)
      next[key] = value
      if (Buffer.byteLength(JSON.stringify(next, null, 2)) > limits.bytes) throw new Error('total')
      values.set(key, structuredClone(value))
    },
  }
  return { values, storage, limits }
}

const account = revision('demo')
const task = { projectId: 'p', taskId: 't' }
const tree = { environment: 'local', hostId: 'local', projectId: 'repo', id: revision('tree') }
const row = { id: 'tree', hostId: 'local', projectId: 'repo', branch: 'demo' }
const board = [{ id: 't', key: 'APP-1' }]
const inventory = async () => ({ trees: [row], truncated: false })

test('refreshes only linked keys on renumbering without reloading unchanged legacy inventory', async () => {
  const { storage, values } = fixture()
  const data = await loadIndex(storage, account)
  const manual = { projectId: 'p', taskId: 'u' }
  const other = { projectId: 'q', taskId: 'u' }
  values.set(treeKey(account, 'p', 't'), [{ id: 'tree', environment: 'local', branch: 'demo' }])
  await migrateBoard(storage, account, 'p', board, data, inventory)
  attach(data, manual, tree, 'demo')
  attach(data, other, tree, 'demo')
  labelTask(data, manual, 'APP-2')
  labelTask(data, other, 'PLAN-2')
  const rows = [{ id: 't', key: 'WEB-1' }, { id: 'u', key: 'WEB-7' }, { id: 'v', key: 'WEB-8' }]
  let reads = 0
  const refresh = () => migrateBoard(storage, account, 'p', rows, data, async () => { reads++; return inventory() })
  assert.equal((await refresh()).changed, true)
  await saveIndex(storage, account, data)
  const saved = await loadIndex(storage, account)
  assert.equal(savedTaskKey(saved, task), 'WEB-1')
  assert.equal(savedTaskKey(saved, manual), 'WEB-7')
  assert.equal(savedTaskKey(saved, other), 'PLAN-2')
  assert.equal(Object.keys(saved.labels).length, 3)
  assert.equal((await refresh()).changed, false)
  assert.equal(reads, 0)
})

test('stores eleven worktrees across restarts with a single primary across Kaneo projects', async () => {
  const { storage } = fixture()
  const data = await loadIndex(storage, account)
  for (let i = 0; i < 10; i++) attach(data, task, { ...tree, id: revision(i) }, 'demo')
  attach(data, task, tree, 'demo')
  attach(data, task, tree, 'demo')
  const other = { projectId: 'q', taskId: 'u' }
  const third = { projectId: 'r', taskId: 'v' }
  attach(data, other, tree, 'demo')
  attach(data, third, tree, 'demo')
  await saveIndex(storage, account, data)
  const restored = await loadIndex(storage, account)
  assert.equal(findLinks(restored, task).length, 11)
  assert.deepEqual(reverseLinks(restored, tree).primary, task)
  assert.deepEqual(reverseLinks(restored, { ...tree, hostId: 'ssh:peer' }).tasks, [])
  const edge = findLinks(restored, task).find(link => link.primary && link.tree?.id === tree.id)!
  const before = JSON.stringify(restored)
  assert.throws(() => detach(restored, task, edge.id))
  assert.throws(() => detach(restored, task, edge.id, task))
  assert.equal(JSON.stringify(restored), before)
  detach(restored, task, edge.id, third)
  assert.deepEqual(reverseLinks(restored, tree).primary, third)
  promote(restored, other, findLinks(restored, other)[0].id)
  assert.deepEqual(reverseLinks(restored, tree).primary, other)
  detach(restored, other, findLinks(restored, other)[0].id)
  assert.deepEqual(reverseLinks(restored, tree).primary, third)
  detach(restored, third, findLinks(restored, third)[0].id)
  assert.deepEqual(reverseLinks(restored, tree).tasks, [])
})

test('keeps the previous complete revision on interrupted publication and all three quota failures', async () => {
  const { storage, limits } = fixture()
  const data = await loadIndex(storage, account)
  attach(data, task, tree, 'demo')
  await saveIndex(storage, account, data)
  const keys = await storage.keys()
  const defaults = { ...limits }
  attach(data, task, { ...tree, hostId: 'ssh:peer' }, 'second')
  for (const limit of [{ interrupt: true }, { bytes: 80 }, { keys: keys.length }, { item: 30 }]) {
    Object.assign(limits, defaults, limit)
    await assert.rejects(saveIndex(storage, account, data))
    assert.deepEqual(await storage.keys(), keys)
    const previous = await loadIndex(storage, account)
    assert.equal(findLinks(previous, task).length, 1)
  }
  Object.assign(limits, defaults)
  await saveIndex(storage, account, data)
  assert.equal(findLinks(await loadIndex(storage, account), task).length, 2)
  assert.equal((await storage.keys()).length, keys.length)
})

test('reconciles delayed access, host collisions, duplicates and legacy writes without reviving unlinks', async () => {
  const { storage, values } = fixture()
  const key = treeKey(account, 'p', 't')
  const old = { id: 'tree', environment: 'local', branch: 'saved' }
  values.set(key, [old, old])
  const data = await loadIndex(storage, account)
  const migrate = (load = inventory) => migrateBoard(storage, account, 'p', board, data, load)
  await migrate(async () => { throw new Error('offline') })
  assert.equal(findLinks(data, task)[0].tree, null)
  await migrate(async () => ({ trees: [row], truncated: true }))
  assert.equal(findLinks(data, task)[0].tree, null)
  await migrate(async () => ({ trees: [row, { ...row, hostId: 'ssh:peer' }], truncated: false }))
  assert.equal(findLinks(data, task)[0].tree, null)
  await migrate()
  assert.equal(findLinks(data, task).length, 1)
  assert.deepEqual(reverseLinks(data, tree).primary, task)
  detach(data, task, findLinks(data, task)[0].id)
  await saveIndex(storage, account, data)
  assert.deepEqual(values.get(key), [old, old])
  values.set(key, [{ ...old, id: 'second' }, old])
  const restored = await loadIndex(storage, account)
  await migrateBoard(storage, account, 'p', board, restored, async () => ({
    trees: [row, { ...row, id: 'second' }], truncated: false,
  }))
  assert.equal(findLinks(restored, task).length, 1)
  assert.deepEqual(reverseLinks(restored, tree).tasks, [])
  assert.deepEqual(reverseLinks(restored, { ...tree, id: revision('second') }).primary, task)
})

test('conflicting legacy edges require a primary choice and survive a restart', async () => {
  const { storage, values } = fixture()
  const data = await loadIndex(storage, account)
  for (const project of ['p', 'q']) {
    values.set(treeKey(account, project, 't'), [{ id: 'tree', environment: 'local', branch: 'same' }])
    await migrateBoard(storage, account, project, board, data, inventory)
  }
  assert.equal(reverseLinks(data, tree).primary, null)
  assert.equal(reverseLinks(data, tree).tasks.length, 2)
  promote(data, task, findLinks(data, task)[0].id)
  await saveIndex(storage, account, data)
  assert.deepEqual(reverseLinks(await loadIndex(storage, account), tree).primary, task)
})

test('migrates 500 unfiltered tasks with ten legacy links each using one environment inventory', async () => {
  const { storage, values } = fixture()
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: 't' + i, key: 'APP-' + i }))
  const trees = Array.from({ length: 10 }, (_, i) => ({ ...row, id: 'tree' + i }))
  for (const item of rows) values.set(treeKey(account, 'p', item.id), trees.map(({ id, branch }) => ({ id, branch, environment: 'local' })))
  const data = await loadIndex(storage, account)
  let calls = 0
  await migrateBoard(storage, account, 'p', rows, data, async () => { calls++; return { trees, truncated: false } })
  await saveIndex(storage, account, data)
  assert.equal(calls, 1)
  const restored = await loadIndex(storage, account)
  assert.equal(reverseLinks(restored, { ...tree, id: revision('tree9') }).tasks.length, 500)
  assert.equal(findLinks(restored, { projectId: 'p', taskId: 't499' }).length, 10)
  assert.equal(values.has(treeKey(account, 'p', 't499')), true)
})

test('retains the verified identity when a rollback adds an unrelated tree under a now different host', async () => {
  const { storage, values } = fixture()
  const key = treeKey(account, 'p', 't')
  const old = { id: 'tree', environment: 'local', branch: 'old' }
  const data = await loadIndex(storage, account)
  values.set(key, [old])
  await migrateBoard(storage, account, 'p', board, data, inventory)
  values.set(key, [old, { ...old, id: 'new' }])
  await migrateBoard(storage, account, 'p', board, data, async () => ({
    trees: [{ ...row, hostId: 'ssh:peer' }, { ...row, id: 'new' }], truncated: false,
  }))
  assert.equal(findLinks(data, task).length, 2)
  assert.deepEqual(reverseLinks(data, tree).primary, task)
  assert.deepEqual(reverseLinks(data, { ...tree, hostId: 'ssh:peer' }).tasks, [])
  values.set(key, [old, {}])
  assert.equal((await migrateBoard(storage, account, 'p', board, data, inventory)).complete, false)
})

test('recovers multipart revisions after a lost pointer response, partial failure and restart', async () => {
  const { storage, values, limits } = fixture()
  const data = await loadIndex(storage, account)
  for (let i = 0; i < 2500; i++) attach(data, task, { ...tree, id: revision(i) }, 'branch/' + i)
  await saveIndex({ ...storage, async set(key, value) {
    await storage.set(key, value)
    if (!key.includes('-part-')) throw new Error('reply lost')
  } }, account, data)
  const count = values.size
  assert.ok(count > 2)
  limits.keys = count + 1
  attach(data, task, tree, 'new')
  await assert.rejects(saveIndex(storage, account, data))
  assert.equal(values.size, count)
  const prior = await loadIndex(storage, account)
  assert.equal(findLinks(prior, task).length, 2500)
  values.set([...values.keys()].find(k => k.includes('-part-'))!, 'invalid')
  await assert.rejects(loadIndex(storage, account))
})

test('manual confirmation of an ambiguous source leaves one exact edge after refresh', async () => {
  const { storage, values } = fixture()
  values.set(treeKey(account, 'p', 't'), [{ id: row.id, environment: 'local', branch: 'old' }])
  const data = await loadIndex(storage, account)
  const ambiguous = async () => ({ trees: [row, { ...row, hostId: 'ssh:peer' }], truncated: false })
  await migrateBoard(storage, account, 'p', board, data, ambiguous)
  attach(data, task, tree, 'confirmed')
  assert.equal(findLinks(data, task).length, 1)
  await migrateBoard(storage, account, 'p', board, data, ambiguous)
  assert.deepEqual(reverseLinks(data, tree).primary, task)
  assert.equal(findLinks(data, task).length, 1)
  assert.equal(findLinks(data, task)[0].unresolved, false)
})

test('an aborted inventory cannot publish a link and stale saves cannot supersede a newer revision', async () => {
  const { storage, values } = fixture()
  values.set(treeKey(account, 'p', 't'), [{ id: row.id, environment: 'local', branch: 'old' }])
  const data = await loadIndex(storage, account)
  const controller = new AbortController()
  await assert.rejects(migrateBoard(storage, account, 'p', board, data, async () => {
    controller.abort()
    return inventory()
  }, controller.signal))
  assert.deepEqual(findLinks(data, task), [])
  const stale = await loadIndex(storage, account)
  attach(data, task, tree, 'verified')
  await saveIndex(storage, account, data)
  await assert.rejects(saveIndex(storage, account, stale))
  assert.deepEqual(reverseLinks(await loadIndex(storage, account), tree).primary, task)
})

test('a newly created tree and its removal never consume an ambiguous 0.3.0 source on another host', async () => {
  const { storage, values } = fixture()
  values.set(treeKey(account, 'p', 't'), [{ id: row.id, environment: 'local', branch: 'old' }])
  const data = await loadIndex(storage, account)
  const remote = { ...tree, hostId: 'ssh:peer' }
  const both = async () => ({ trees: [row, { ...row, hostId: remote.hostId }], truncated: false })
  attach(data, task, remote, 'new', 'created')
  assert.equal((await migrateBoard(storage, account, 'p', board, data, both)).complete, false)
  assert.equal(findLinks(data, task).length, 2)
  detach(data, task, findLinks(data, task).find(link => link.tree)!.id)
  attach(data, task, remote, 'new', 'created')
  assert.equal(findLinks(data, task).length, 2)
  detach(data, task, findLinks(data, task).find(link => link.tree)!.id)
  await migrateBoard(storage, account, 'p', board, data, inventory)
  assert.deepEqual(reverseLinks(data, tree).primary, task)
  assert.equal(await legacyCovered(storage, account, data), true)
})

test('retries unresolved identities even after a rollback evicts their original source', async () => {
  const { storage, values } = fixture()
  const key = treeKey(account, 'p', 't')
  values.set(key, [{ id: row.id, environment: 'local', branch: 'old' }])
  const data = await loadIndex(storage, account)
  const partial = async () => ({ trees: [], truncated: true })
  await migrateBoard(storage, account, 'p', board, data, partial)
  values.delete(key)
  await migrateBoard(storage, account, 'p', board, data, partial)
  assert.equal(await legacyCovered(storage, account, data), false)
  await saveIndex(storage, account, data)
  const after = await loadIndex(storage, account)
  await migrateBoard(storage, account, 'p', board, after, inventory)
  assert.deepEqual(reverseLinks(after, tree).primary, task)
  assert.equal(await legacyCovered(storage, account, after), true)
})

test('only previously attributed legacy keys can be excluded for a different account', async () => {
  const { storage, values } = fixture()
  values.set(treeKey(account, 'p', 't'), [{ id: row.id, environment: 'local', branch: 'old' }])
  const other = await loadIndex(storage, revision('other'))
  assert.equal(await legacyCovered(storage, revision('other'), other), false)
  const data = await loadIndex(storage, account)
  await migrateBoard(storage, account, 'p', board, data, inventory)
  await saveIndex(storage, account, data)
  assert.equal(await legacyCovered(storage, revision('other'), other), true)
  values.set(treeKey(account, 'p', 'unknown'), [])
  assert.equal(await legacyCovered(storage, revision('other'), other), false)
})

test('pending records never share labels across tasks with unverified equal IDs', async () => {
  const { storage, values } = fixture()
  const data = await loadIndex(storage, account)
  for (const project of ['p', 'q']) {
    values.set(treeKey(account, project, 't'), [{ id: row.id, environment: 'local', branch: 'old-' + project }])
    await migrateBoard(storage, account, project, board, data, async () => ({ trees: [], truncated: true }))
    assert.equal(findLinks(data, { projectId: project, taskId: 't' })[0].branch, 'old-' + project)
  }
})

test('a concurrent publication by the same account cannot certify an old empty snapshot', async () => {
  const { storage, values } = fixture()
  values.set(treeKey(account, 'p', 't'), [{ id: row.id, environment: 'local', branch: 'old' }])
  const prior = await loadIndex(storage, account)
  const data = await loadIndex(storage, account)
  await migrateBoard(storage, account, 'p', board, data, inventory)
  await saveIndex(storage, account, data)
  assert.equal(await legacyCovered(storage, account, prior), false)
  assert.equal(await legacyCovered(storage, account, data), true)
})

test('rechecks a changed legacy record after rollback without guessing which host owns it', async () => {
  const { storage, values } = fixture()
  const key = treeKey(account, 'p', 't')
  const old = { id: row.id, environment: 'local', branch: 'ssh-branch' }
  const ssh = { ...row, hostId: 'ssh:peer' }
  const data = await loadIndex(storage, account)
  values.set(key, [old])
  await migrateBoard(storage, account, 'p', board, data, async () => ({ trees: [ssh], truncated: false }))
  values.set(key, [{ ...old, branch: 'now-local' }])
  const result = await migrateBoard(storage, account, 'p', board, data, async () => ({ trees: [ssh, row], truncated: false }))
  assert.equal(result.complete, false)
  assert.deepEqual(reverseLinks(data, { ...tree, hostId: ssh.hostId }).primary, task)
  assert.equal(findLinks(data, task).find(link => link.tree === null)?.branch, 'now-local')
  await migrateBoard(storage, account, 'p', board, data, inventory)
  assert.deepEqual(reverseLinks(data, tree).primary, task)
  assert.equal(findLinks(data, task).length, 2)
})
