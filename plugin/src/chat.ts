import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const cli = process.env.ORCA_CLI_COMMAND || (process.platform === 'darwin'
  ? '/Applications/Orca.app/Contents/Resources/bin/orca' : 'orca')

type ChatTarget = { id: string; label: string; workspace: string; worktreeId: string; updatedAt: number }
export type ChatGroup = { id: string; label: string; chats: { id: string; label: string }[] }
type CliResponse = { ok?: boolean; result?: Record<string, unknown> }

function rows(response: CliResponse | null, field: string): Record<string, unknown>[] {
  const values = response?.ok ? response.result?.[field] : null
  return Array.isArray(values) ? values.filter(value => value && typeof value === 'object') : []
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

async function run(args: string[], maxBuffer = 1024 * 1024, timeout = 20_000, environment: string | null = 'local'): Promise<CliResponse> {
  const { stdout } = await exec(cli, [...args, ...(environment ? ['--environment', environment] : []), '--json'], {
    timeout,
    maxBuffer,
    windowsHide: true
  })
  return JSON.parse(stdout) as CliResponse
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

export function groupChats(chats: ChatTarget[], worktrees: Record<string, unknown>[], projects: Record<string, unknown>[]): ChatGroup[] {
  const projectNames = new Map<string, string>()
  const projectByRepo = new Map<string, string>()
  for (const project of projects) {
    const id = str(project.id)
    if (!id) continue
    projectNames.set(id, str(project.displayName) || id)
    for (const repoId of Array.isArray(project.sourceRepoIds) ? project.sourceRepoIds : []) {
      if (typeof repoId === 'string') projectByRepo.set(repoId, id)
    }
  }
  const projectsByWorktree = new Map(worktrees.map(tree => [
    str(tree.id), str(tree.projectId) || projectByRepo.get(str(tree.repoId)) || ''
  ]))
  const groups = new Map<string, ChatGroup>()
  // Первый чат каждой группы задаёт её позицию среди проектов.
  for (const chat of [...chats].sort((a, b) => b.updatedAt - a.updatedAt || a.label.localeCompare(b.label))) {
    const repoId = chat.worktreeId.split('::', 1)[0]
    const projectId = projectsByWorktree.get(chat.worktreeId) || projectByRepo.get(repoId) || ''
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
    const { stdout } = await exec(cli, ['agent', 'send', '--help'], { timeout: 5000 })
    return /^orca agent send\s*$/m.test(stdout) || /Usage:\s+orca agent send\b/.test(stdout)
  } catch {
    return false
  }
}

export async function sendChat(id: string, message: string) {
  try {
    const response = await run(['agent', 'send', 'orca_session_id:' + id, message])
    if (response.ok && response.result) return
  } catch (error) {
    let code: string | undefined
    try { code = JSON.parse((error as { stdout?: string }).stdout || '').error?.code } catch {}
    if (code === 'agent_send_refused' || code === 'agent_not_chat' || code === 'agent_not_found') {
      throw new Error('Orca отклонила отправку. Проверьте, что чат доступен.')
    }
  }
  throw new Error('Orca не подтвердила приём сообщения. Проверьте чат перед повторной отправкой.')
}

type Choice = { id: string; label: string }

export async function listOrcaProjects(environment: string): Promise<Choice[]> {
  const response = await run(['project', 'list'], 1024 * 1024, 10000, environment)
  if (!response.ok || !Array.isArray(response.result?.projects)) throw new Error('Не удалось получить проекты Orca.')
  return rows(response, 'projects').flatMap(row => {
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
  reference: string; source: string; agent: string; surface: '' | 'chat' | 'terminal';
  model: string; effort: string; prompt: string; activate: boolean
}

export function worktreeArgs(options: CreateWorktreeOptions): string[] {
  const args = ['worktree', 'create', '--project-host-setup', options.setupId, '--name', options.name,
    '--setup', options.setup, '--reference', options.reference]
  const add = (flag: string, value: string) => { if (value) args.push(flag, value) }
  add('--branch', options.branch)
  add('--base-branch', options.base)
  add('--comment', options.note)
  if (options.parent) add('--parent-worktree', 'worktree:' + options.parent)
  else args.push('--no-parent')
  if (options.source !== options.reference) add('--reference', options.source)
  if (options.agent) {
    add('--agent', options.agent)
    add('--surface', options.surface)
    add('--model', options.model)
    add('--effort', options.effort)
    add('--prompt', options.prompt)
  }
  if (options.activate) args.push('--activate')
  return args
}

export async function createOrcaWorktree(options: CreateWorktreeOptions) {
  try {
    const result = await run(worktreeArgs(options), 1024 * 1024, 90_000, options.environment)
    if (!result.ok || !result.result) throw new Error()
    const worktree = result.result.worktree
    const branchName = worktree && typeof worktree === 'object'
      ? str((worktree as Record<string, unknown>).branch) : str(result.result.branch)
    return { branch: branchName }
  } catch {
    throw new Error('Orca не подтвердила создание. Проверьте список worktree перед повтором.')
  }
}
