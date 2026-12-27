import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultQuery, startupView, selectView, withTree, refreshTask } from '../plugin/src/board-query.ts'

const query = { ...defaultQuery(), statuses: ['qa'], quick: 'pinned', text: 'APP-10' }
const board = { query: { ...defaultQuery(), mine: true }, views: [{ id: 'one', name: 'QA', query }], defaultId: 'one' }

test('startup restores the default without text, falling back to last filters after deletion', () => {
  assert.deepEqual(startupView(board), { activeId: 'one', query: { ...query, text: '' } })
  assert.deepEqual(startupView({ ...board, views: [] }), { activeId: '', query: board.query })
  assert.deepEqual(selectView(board, '', 'one'), { activeId: 'one', query })
  for (const id of ['one', '']) {
    assert.deepEqual(selectView(board, 'one', id), { activeId: '', query: { ...defaultQuery(), scope: 'all' } })
  }
})

test('an uncertain workspace clears only the tree condition and never mutates a saved view', () => {
  const tree = { ...query, quick: 'activeTree' }
  assert.equal(withTree(tree, undefined), tree)
  assert.equal(withTree(tree, []), tree)
  assert.deepEqual(withTree(tree, null), { ...query, quick: 'all' })
  assert.equal(withTree(query, null), query)
  assert.equal(tree.quick, 'activeTree')
})

test('refreshes IDs and labels independently and keeps known labels on an incomplete read', () => {
  const old = { id: 'task', assigneeId: 'a', assignee: 'Sam', labels: ['old'], labelDetails: [{ id: 'x', name: 'old' }] }
  const fresh = { ...old, labels: ['new'], labelDetails: [{ id: 'y', name: 'new' }] }
  assert.deepEqual(refreshTask(old, fresh, []).labels, ['new'])
  assert.deepEqual(refreshTask(old, { ...fresh, labelsUnavailable: true }, []).labels, ['old', 'new'])
  assert.equal(refreshTask(old, { ...old, assigneeId: 'b' }, []).assigneeId, 'b')
  assert.deepEqual(refreshTask(old, { ...old, labels: [], labelDetails: [] }, []).labels, [])
})
