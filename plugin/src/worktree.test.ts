import { assert, test } from 'orca/testing'
import { groupChats, worktreeArgs } from './chat.ts'

const required = {
  environment: 'local', setupId: 'target-one', name: 'K-1',
  branch: '', base: '', parent: '', note: '', setup: 'skip' as const, source: '',
  agent: '', surface: '' as const, model: '', effort: '', prompt: '', activate: true
}

test('режим по умолчанию создаёт независимое дерево без запуска агента', () => {
  assert.deepEqual(worktreeArgs(required), [
    'worktree', 'create', '--project-host-setup', 'target-one', '--name', 'K-1',
    '--setup', 'skip', '--no-parent', '--activate'
  ])
})

test('передаёт выбранный источник, родителя и настройки запуска отдельными аргументами', () => {
  const args = worktreeArgs({
    ...required, branch: 'task/k-1', base: 'develop', parent: 'repo::/path',
    note: 'Две строки\nЗаметка', setup: 'inherit', source: 'https://github.com/example/repo/pull/42',
    agent: 'codex', surface: 'chat', model: 'gpt-test', effort: 'medium', prompt: 'Сделай план', activate: false
  })
  assert.deepEqual(args.slice(6), [
    '--setup', 'inherit', '--branch', 'task/k-1',
    '--base-branch', 'develop', '--comment=Две строки\nЗаметка', '--parent-worktree', 'worktree:repo::/path',
    '--reference', 'https://github.com/example/repo/pull/42', '--agent', 'codex', '--surface', 'chat',
    '--model', 'gpt-test', '--effort', 'medium', '--prompt=Сделай план'
  ])
})

test('дефисы в поручении и заметке не меняют параметры запуска', () => {
  for (const prompt of ['- исправить сборку', '--activate', '--setup=run\nпроверить "проект"']) {
    const args = worktreeArgs({ ...required, agent: 'codex', note: '--activate', prompt, activate: false })
    assert.deepEqual(args.slice(8), ['--comment=--activate', '--no-parent', '--agent', 'codex', '--prompt=' + prompt])
  }
})

test('local chats ignore remote ID collisions and ambiguous local ownership', () => {
  const chats = [{ id: 'chat', label: 'Chat', workspace: '', worktreeId: 'repo::tree', updatedAt: 1 }]
  const local = { id: 'repo::tree', hostId: 'local', projectId: 'local-group' }
  const ssh = { ...local, hostId: 'ssh:peer', projectId: 'other' }
  const projects = [{ id: local.projectId, sourceRepoIds: ['repo'] }, { id: ssh.projectId }]
  for (const rows of [[local, ssh], [ssh, local]]) {
    assert.equal(groupChats(chats, rows, projects)[0].id, local.projectId)
  }
  const conflict = { ...local, projectId: 'other' }
  for (const rows of [[local, conflict], [conflict, local]]) {
    assert.equal(groupChats(chats, rows, projects)[0].id, 'workspace:unassigned')
  }
})

test('собирает чаты основного и дополнительных деревьев одного проекта по общему ID', () => {
  const chats = [
    { id: 'old', label: 'Old', workspace: 'feature', worktreeId: 'old-tree', updatedAt: 1 },
    { id: 'new', label: 'New', workspace: 'main', worktreeId: 'new-tree', updatedAt: 5 }
  ]
  const worktrees = [
    { id: 'old-tree', repoId: 'repo-one' },
    { id: 'new-tree', projectId: 'project-one', repoId: 'repo-one' }
  ]
  const projects = [
    { id: 'project-empty', displayName: 'Empty' },
    { id: 'project-one', displayName: 'Project', sourceRepoIds: ['repo-one'] }
  ]
  assert.deepEqual(groupChats(chats, worktrees, projects), [
    { id: 'project-one', label: 'Project', chats: [{ id: 'new', label: 'New (main)' }, { id: 'old', label: 'Old (feature)' }] },
    { id: 'project-empty', label: 'Empty', chats: [] }
  ])
})
