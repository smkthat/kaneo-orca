import { execute, run, type CliResponse } from './orca-cli.ts'
import { chatReceipt, replayOnce, worktreeReceipt } from './orca-receipts.ts'
import { worktreeReference } from './orca-reference.ts'

type ChatTarget = { id: string; label: string; workspace: string; worktreeId: string; updatedAt: number }
export type ChatGroup = { id: string; label: string; chats: { id: string; label: string }[] }

function rows(response: CliResponse | null, field: string): Record<string, unknown>[] {
  const values = response?.ok ? response.result?.[field] : null
  return Array.isArray(values) ? values.filter(value => value && typeof value === 'object') : []
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export async function listChats(): Promise<ChatTarget[]> {
  const response = await run(['agent', 'list'], 8 * 1024 * 1024).catch(() => null)
  if (!response?.ok || !Array.isArray(response.result?.agents)) throw new Error('Не удалось получить список чатов Orca.')
  const chats: ChatTarget[] = []
  for (const row of rows(response, 'agents')) {
    if (row.kind !== 'chat' || row.hostId !== 'local' || typeof row.orcaSessionId !== 'string') continue
    const id = row.orcaSessionId.replace(/^orca_session_id:/, '')
    if (!/^[\da-f-]{36}$/i.test(id)) continue
    const label = str(row.title) || str(row.agent) || 'Чат Orca'
    chats.push({
      id, label, workspace: str(row.workspace), worktreeId: str(row.worktreeId),
      updatedAt: typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0
    })
  }
  return chats
}

/** Only local chats are listed. Ambiguous owners must remain unassigned regardless of CLI row order. */
export function groupChats(chats: ChatTarget[], worktrees: Record<string, unknown>[], projects: Record<string, unknown>[]): ChatGroup[] {
  function record(map: Map<string, string>, id: string, owner: string) {
    if (id) map.set(id, map.has(id) && map.get(id) !== owner ? '' : owner)
  }
  const projectNames = new Map<string, string>()
  const projectByRepo = new Map<string, string>()
  for (const project of projects) {
    const id = str(project.id)
    if (!id) continue
    projectNames.set(id, str(project.displayName) || id)
    for (const repoId of Array.isArray(project.sourceRepoIds) ? project.sourceRepoIds : []) {
      if (typeof repoId === 'string') record(projectByRepo, repoId, id)
    }
  }
  const projectsByWorktree = new Map<string, string>()
  for (const tree of worktrees) {
    if (tree.hostId != null && tree.hostId !== 'local') continue
    record(projectsByWorktree, str(tree.id), str(tree.projectId) || projectByRepo.get(str(tree.repoId)) || '')
  }
  const groups = new Map<string, ChatGroup>()
  // Первый чат каждой группы задаёт её позицию среди проектов.
  for (const chat of [...chats].sort((a, b) => b.updatedAt - a.updatedAt || a.label.localeCompare(b.label))) {
    const repoId = chat.worktreeId.split('::', 1)[0]
    const projectId = projectsByWorktree.get(chat.worktreeId) ?? projectByRepo.get(repoId) ?? ''
    const project = projectNames.get(projectId)
    const key = project ? projectId : 'workspace:unassigned'
    let group = groups.get(key)
    if (!group) {
      group = { id: key, label: project || 'Без проекта', chats: [] }
      groups.set(key, group)
    }
    const label = chat.workspace && chat.workspace !== project
      ? chat.label + ' (' + chat.workspace + ')' : chat.label
    group.chats.push({ id: chat.id, label })
  }
  for (const [id, label] of projectNames) {
    if (!groups.has(id)) groups.set(id, { id, label, chats: [] })
  }
  return [...groups.values()]
}

export async function listChatGroups() {
  const [chats, worktrees, projects] = await Promise.all([
    listChats(),
    run(['worktree', 'list', '--limit', '1000'], 8 * 1024 * 1024).catch(() => null),
    run(['project', 'list']).catch(() => null)
  ])
  return groupChats(chats, rows(worktrees, 'worktrees'), rows(projects, 'projects'))
}

export async function supportsChatSend() {
  try {
    const { stdout } = await execute(['agent', 'send', '--help'], 1024 * 1024, 5000)
    return /^(?:Usage:\s+)?orca(?:-ide|-dev)?(?:\.exe)? agent send(?:\s|$)/im.test(stdout.trim())
  } catch {
    return false
  }
}

export async function sendChat(id: string, message: string) {
  const args = ['agent', 'send', '--id=orca_session_id:' + id, '--text=' + message]
  const response = await replayOnce(await run(args), { chatId: id }, requestId =>
    run([...args, '--retry-request', requestId], 1024 * 1024, 10_000))
  return chatReceipt(response, id)
}

type Choice = { id: string; label: string }

/** Reject omitted hosts and malformed or duplicated rows before suggesting any names. */
export function completeProjectCatalog(response: CliResponse) {
  const result = response.result
  const projects = rows(response, 'projects')
  const scope = result?.hostScope as { omittedHostIds?: unknown[] } | undefined
  return response.ok && Array.isArray(result?.projects) && result.projects.length === projects.length &&
    result.truncated !== true && !scope?.omittedHostIds?.length &&
    (typeof result.totalCount !== 'number' || result.totalCount === projects.length) &&
    new Set(projects.map(row => row.id)).size === projects.length &&
    projects.every(p => str(p.id) && str(p.displayName) && Array.isArray(p.sourceRepoIds))
}

/** Project IDs exposed to the plugin host are repo IDs. CLI groups own the link IDs. */
export async function localInventory() {
  const [worktrees, catalog] = await Promise.all([
    run(['worktree', 'list', '--limit', '1000'], 8 * 1024 * 1024, 10000, 'local'),
    run(['project', 'list'], 1024 * 1024, 10000, 'local'),
  ])
  const trees = rows(worktrees, 'worktrees')
  const projects = rows(catalog, 'projects')
  const complete = completeProjectCatalog(catalog) && !knownWorktrees(worktrees).truncated
  return { trees, projects, complete }
}

export async function listOrcaProjects(environment: string): Promise<Choice[]> {
  const response = await run(['project', 'list'], 1024 * 1024, 10000, environment)
  if (!completeProjectCatalog(response)) throw new Error('Не удалось получить полный список локальных проектов Orca.')
  return rows(response, 'projects').filter(row => row.kind === 'git').flatMap(row => {
    const id = str(row.id)
    return id ? [{ id, label: str(row.displayName) || id }] : []
  })
}
export type WorktreeTarget = Choice & { projectId: string; hostId: string; hostLabel: string; repoId: string }
export type WorktreeParent = Choice & { projectId: string; hostId: string; repoId: string }

export async function listWorktreeEnvironments(): Promise<Choice[]> {
  const local = { id: 'local', label: 'Эта Orca' }
  const response = await run(['environment', 'list'], 1024 * 1024, 5000, null).catch(() => null)
  return [local, ...rows(response, 'environments').flatMap(row => {
    const id = str(row.id)
    return id && id !== local.id ? [{ id, label: str(row.name) || str(row.displayName) || id }] : []
  })]
}

export async function listKnownWorktrees(environment: string) {
  const response = await run(['worktree', 'list', '--limit', '1000'], 8 * 1024 * 1024, 10000, environment)
  return knownWorktrees(response)
}

export function knownWorktrees(response: CliResponse) {
  const result = response.result
  if (!response.ok || !Array.isArray(result?.worktrees)) throw new Error('Не удалось получить рабочие деревья Orca.')
  const trees = rows(response, 'worktrees').filter(row => str(row.id))
    .map(row => ({
      id: str(row.id), branch: str(row.branch),
      ...(str(row.hostId) && { hostId: str(row.hostId) }),
      ...(str(row.projectId) && { projectId: str(row.projectId) }),
    }))
  const scope = result.hostScope as { omittedHostIds?: unknown[] } | undefined
  const truncated = result.truncated === true || (result.worktrees.length >= 1000 && result.truncated !== false) || result.worktrees.length > trees.length ||
    (typeof result.totalCount === 'number' && result.totalCount > trees.length) ||
    Boolean(scope?.omittedHostIds?.length)
  return { trees, truncated }
}

export async function listWorktreeOptions(environment: string) {
  const [setups, projects, hosts, worktrees, agents] = await Promise.all([
    run(['project', 'setups'], 1024 * 1024, 10000, environment),
    run(['project', 'list'], 1024 * 1024, 10000, environment).catch(() => null),
    environment === 'local' ? run(['host', 'list'], 1024 * 1024, 5000, null).catch(() => null) : null,
    run(['worktree', 'list', '--limit', '1000'], 8 * 1024 * 1024, 10000, environment).catch(() => null),
    run(['agent', 'installed'], 1024 * 1024, 10000, environment).catch(() => null)
  ])
  if (!setups.ok || !Array.isArray(setups.result?.setups)) throw new Error('Не удалось получить проекты Orca.')
  const names = new Map(rows(projects, 'projects').map(row => [str(row.id), str(row.displayName)]))
  const hostNames = new Map(rows(hosts, 'hosts').map(row => [str(row.id), str(row.name) || str(row.displayName)]))
  const targets: WorktreeTarget[] = rows(setups, 'setups')
    .filter(row => row.kind === 'git' && row.setupState === 'ready' && str(row.id) && str(row.projectId) && str(row.hostId))
    .map(row => {
      const projectId = str(row.projectId), hostId = str(row.hostId)
      return { id: str(row.id), projectId, hostId, repoId: str(row.repoId),
        label: names.get(projectId) || str(row.displayName) || projectId,
        hostLabel: hostId === 'local' ? (environment === 'local' ? 'Локальный компьютер' : 'Хост Orca Server') : hostNames.get(hostId) || hostId }
    }).sort((a, b) => a.label.localeCompare(b.label) || a.hostLabel.localeCompare(b.hostLabel))
  const parents: WorktreeParent[] = rows(worktrees, 'worktrees')
    .filter(row => row.git !== false && !row.isArchived && !row.isBare && str(row.id))
    .map(row => ({ id: str(row.id), label: str(row.displayName) || str(row.branch) || str(row.id),
      projectId: str(row.projectId), repoId: str(row.repoId), hostId: str(row.hostId) }))
  const agentChoices: Choice[] = rows(agents, 'agents').filter(row => str(row.id))
    .map(row => ({ id: str(row.id), label: str(row.name) || str(row.id) }))
  return { targets, parents, agents: agentChoices }
}

export type CreateWorktreeOptions = {
  environment: string; setupId: string; name: string; branch: string; base: string;
  parent: string; note: string; setup: 'skip' | 'run' | 'inherit';
  source: string; agent: string; surface: '' | 'chat' | 'terminal';
  model: string; effort: string; prompt: string; activate: boolean
}

export function worktreeArgs(options: CreateWorktreeOptions): string[] {
  const args = ['worktree', 'create', '--project-host-setup', options.setupId, '--name', options.name,
    '--setup', options.setup]
  const add = (flag: string, value: string) => { if (value) args.push(flag, value) }
  add('--branch', options.branch)
  add('--base-branch', options.base)
  // Текст может начинаться с "--". Передаём его вместе с именем параметра.
  if (options.note) args.push('--comment=' + options.note)
  if (options.parent) add('--parent-worktree', 'worktree:' + options.parent)
  else args.push('--no-parent')
  add('--reference', worktreeReference(options.source))
  if (options.agent) {
    add('--agent', options.agent)
    add('--surface', options.surface)
    add('--model', options.model)
    add('--effort', options.effort)
    if (options.prompt) args.push('--prompt=' + options.prompt)
  }
  if (options.activate) args.push('--activate')
  return args
}

export async function createOrcaWorktree(options: CreateWorktreeOptions) {
  const args = worktreeArgs(options)
  const first = await run(args, 1024 * 1024, 80_000, options.environment)
  const response = await replayOnce(first, options.agent ? 'launch' : 'create', id =>
    run([...args, '--retry-request', id], 1024 * 1024, 10_000, options.environment))
  return worktreeReceipt(response, options)
}
