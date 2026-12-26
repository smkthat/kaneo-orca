import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  checkConnection, getBranchPattern, getRelatedTasks, getTask, getTaskSummary, listBoard, listProjects, listTaskRelations,
  normalizeApiUrl, normalizeWebUrl, taskWebUrl
} from './api.ts'
import type { Config, Project, Task } from './api.ts'
import { kaneoAvatarUrl, readAvatar } from './avatar.ts'
import { loadActivity } from './task-activity.ts'
import { OutcomeUnknown } from './orca-receipts.ts'
import { validRef } from './git-ref.ts'
import { taskMessage } from './task-message.ts'
import { linkedTrees, rememberTree, treeKey } from './tree-links.ts'
import { createBoardPages } from './board-pages.ts'
import * as hostCli from './chat.ts'
import type { MessageContext, PanelState, ProjectLink, TaskCard, TaskRow } from './protocol.ts'

type Connection = Config & { connectionId: string; userId: string; account: string; projectId: string }
const secretName = 'connection-v1'

function publicState(config: Connection | null): PanelState {
  return {
    connected: Boolean(config), apiUrl: config?.apiUrl ?? '', webUrl: config?.webUrl ?? '',
    account: config?.account ?? '', projectId: config?.projectId ?? '',
    themeScope: config ? accountScope(config) : ''
  }
}

function requiredText(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Не указано поле «' + label + '».')
  return value.trim()
}

function accountScope(config: Connection) {
  const account = JSON.stringify([config.apiUrl, config.userId])
  return createHash('sha256').update(account).digest('hex')
}

function row(task: Task, project: Project, userId: string): TaskRow {
  return {
    id: task.id, key: task.number == null ? task.id : project.slug + '-' + task.number,
    title: task.title, status: task.status, statusName: task.statusName || task.status,
    priority: task.priority, assignee: task.assigneeName || '', mine: task.assigneeId === userId,
    labels: task.labels, isSubtask: task.isSubtask, bucket: task.bucket, assigned: Boolean(task.assigneeId),
    labelDetails: task.labelDetails, dueDate: task.dueDate,
    ...(task.subtaskCounts ? { subtaskCounts: task.subtaskCounts } : {})
  }
}

export default function activate(orca: OrcaWorkerApi) {
  registerHandlers(orca, hostCli)
}

export function registerHandlers(orca: OrcaWorkerApi, cli: typeof hostCli) {
  const {
    createOrcaWorktree, listWorktreeEnvironments, listWorktreeOptions, listOrcaProjects,
    listChatGroups, sendChat, supportsChatSend,
  } = cli
  let catalog: { connection: string; projects: Project[] } | null = null
  const boardPages = createBoardPages()
  const columns = new Map<string, string>()
  let boardAvatars: { scope: string; images: Map<string, string> } | undefined
  let sequence = Promise.resolve()
  function change<T>(fn: () => Promise<T>): Promise<T> {
    const next = sequence.then(fn)
    sequence = next.then(() => {}, () => {})
    return next
  }

  async function connection(): Promise<Connection | null> {
    const raw = await orca.secrets.get(secretName)
    return raw ? JSON.parse(raw) as Connection : null
  }
  async function requireConnection() {
    const config = await connection()
    if (!config) throw new Error('Подключите Kaneo в настройках панели.')
    return config
  }
  function scope(config: Connection) { return config.connectionId }
  async function projects(config: Connection, refresh = false, warn?: (message: string) => void, signal?: AbortSignal) {
    const key = scope(config)
    if (!refresh && catalog?.connection === key) return catalog.projects
    const result = await listProjects(config, warn, signal)
    catalog = {connection: key, projects: result}
    return result
  }
  async function findProject(config: Connection, id: string) {
    const project = (await projects(config)).find(entry => entry.id === id)
    if (!project) throw new Error('Проект недоступен. Обновите список проектов.')
    return project
  }
  async function card(config: Connection, projectId: string, taskId: string, signal: AbortSignal): Promise<TaskCard> {
    const project = await findProject(config, projectId)
    const task = await getTask(config, project.id, requiredText(taskId, 'Задача'), signal)
    const imageScope = JSON.stringify([scope(config), projectId])
    const imageKey = JSON.stringify([task.id, task.assigneeId])
    const assigneeImage = kaneoAvatarUrl(config, task.assigneeImage) ||
      (boardAvatars?.scope === imageScope ? boardAvatars.images.get(imageKey) : undefined)
    return {
      ...row(task, project, config.userId), ...(assigneeImage ? { assigneeImage } : {}),
      statusName: columns.get(JSON.stringify([scope(config),project.id,task.status])) ?? task.statusName ?? task.status,
      ...(task.labelsUnavailable ? { labelsUnavailable: true } : {}),
      number: task.number, description: task.description ?? '', url: taskWebUrl(config.webUrl, project.workspaceId, project.id, task.id)
    }
  }

  async function verifyTask(config: Connection, input: MessageContext & { projectId: string; taskId: string }) {
    const project = await findProject(config, requiredText(input?.projectId, 'Проект Kaneo'))
    const task = await getTaskSummary(config, project.id, requiredText(input?.taskId, 'Задача'))
    const key = row(task, project, config.userId).key
    const url = taskWebUrl(config.webUrl, project.workspaceId, project.id, task.id)
    if (input.expectedKey !== key || input.expectedUrl !== url) {
      throw new Error('Номер или адрес изменился. Откройте карточку ещё раз.')
    }
    const excerpt = input.excerpt
    if (typeof excerpt !== 'string' || excerpt.length > 4000 || excerpt.includes('\0') ||
        (excerpt && !(task.description ?? '').replace(/\r\n?/g, '\n').includes(excerpt))) {
      throw new Error('Проверьте фрагмент описания. Обновите карточку и выберите его заново.')
    }
    return { key, url }
  }

  async function projectLinks(config: Connection): Promise<ProjectLink[]> {
    const saved = await orca.secrets.get('project-links-' + accountScope(config))
    const links: ProjectLink[] = saved ? JSON.parse(saved) : []
    return links.map(link => ({ ...link, pattern: link.pattern.replace('<id>', '{id}') }))
  }

  async function saveLinks(config: Connection, links: ProjectLink[]) {
    await orca.secrets.set('project-links-' + accountScope(config), JSON.stringify(links))
    return { links }
  }

  orca.panels.handle('orcaProjects', async () => {
    await requireConnection()
    const environments = await listWorktreeEnvironments()
    const available = await Promise.allSettled(environments.map(row => listOrcaProjects(row.id)))
    const projectsById = new Map<string, { id: string; label: string }>()
    for (const result of available) {
      if (result.status === 'fulfilled') {
        for (const project of result.value) {
          if (!projectsById.has(project.id)) projectsById.set(project.id, project)
        }
      }
    }
    if (!available.some(result => result.status === 'fulfilled')) throw new Error('Не удалось получить проекты Orca.')
    return { projects: [...projectsById.values()].sort((a, b) => a.label.localeCompare(b.label)) }
  })
  orca.panels.handle('projectLinks', async () => ({ links: await projectLinks(await requireConnection()) }))
  orca.panels.handle('saveProjectLink', input => change(async () => {
    const config = await requireConnection()
    const kaneoId = requiredText(input?.kaneoId, 'Проект Kaneo')
    const orcaId = requiredText(input?.orcaId, 'Проект Orca')
    const pattern = requiredText(input?.pattern, 'Шаблон ветки').replace('<id>', '{id}')
    const parts = pattern.split('{id}')
    if (orcaId.length > 2000 || pattern.length > 100 || parts.length !== 2 || !validRef(parts.join('infra-2'))) {
      throw new Error('Укажите шаблон Git-ветки с одним {id}, например task/{id}.')
    }
    await findProject(config, kaneoId)
    const links = (await projectLinks(config)).filter(link => link.kaneoId !== kaneoId)
    return saveLinks(config, [...links, { kaneoId, orcaId, pattern }])
  }))
  orca.panels.handle('removeProjectLink', input => change(async () => {
    const config = await requireConnection()
    const kaneoId = requiredText(input?.kaneoId, 'Проект Kaneo')
    return saveLinks(config, (await projectLinks(config)).filter(link => link.kaneoId !== kaneoId))
  }))

  const pendingWorktrees = new Set<string>()
  const pendingChats = new Set<string>()
  orca.panels.handle('linkedTrees', async input => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId, 'Проект Kaneo'))
    const key = treeKey(accountScope(config), project.id, requiredText(input?.taskId, 'Задача'))
    const trees = await linkedTrees(orca.storage, key, cli)
    if (scope(config) !== scope(await requireConnection())) throw new Error('Подключение Kaneo изменилось.')
    return { trees }
  })
  async function checkEnvironment(environment: string) {
    if (environment !== 'local' && !(await listWorktreeEnvironments()).some(row => row.id === environment)) {
      throw new Error('Выберите подключённый Orca Server.')
    }
    return environment
  }

  orca.panels.handle('worktreeEnvironments', async () => ({ environments: await listWorktreeEnvironments() }))
  orca.panels.handle('worktreeOptions', async input =>
    listWorktreeOptions(await checkEnvironment(requiredText(input?.environment, 'Окружение'))))
  orca.panels.handle('createWorktree', async (input, { signal }) => {
    const started = Date.now()
    const config = await requireConnection()
    const bounded = (value: unknown, limit: number, label: string, prose = false) => {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text.length > limit || (!prose && text.startsWith('-')) || text.includes('\0')) throw new Error('Проверьте поле «' + label + '».')
      return text
    }
    const environment = await checkEnvironment(requiredText(input?.environment, 'Окружение'))
    const setupId = requiredText(input?.setupId, 'Проект и хост')
    const name = bounded(input?.name, 160, 'Название')
    const branch = bounded(input?.branch, 160, 'Ветка')
    const base = bounded(input?.base, 160, 'Базовая ветка')
    const source = bounded(input?.source, 2000, 'Связанная задача или PR')
    const parent = bounded(input?.parent, 2000, 'Родительское дерево')
    const note = bounded(input?.note, 4000, 'Заметка', true)
    const agent = bounded(input?.agent, 100, 'Агент')
    const model = bounded(input?.model, 200, 'Модель')
    const effort = bounded(input?.effort, 100, 'Усилие')
    const instruction = bounded(input?.prompt, 8000, 'Первое сообщение', true)
    const surface = input?.surface === 'chat' || input?.surface === 'terminal' ? input.surface : ''
    const setup = input?.setup === 'run' || input?.setup === 'inherit' ? input.setup : 'skip'
    if (!name || (branch && !validRef(branch)) || (base && !validRef(base))) throw new Error('Проверьте название и ветки.')
    if (agent && effort && !model) throw new Error('Для настройки усилия укажите модель.')
    if (!agent && (instruction || input?.includeTask)) throw new Error('Укажите агента для первого сообщения.')

    const key = JSON.stringify([environment, setupId, branch || name])
    if (pendingWorktrees.has(key)) throw new Error('Orca уже создаёт это рабочее дерево.')
    pendingWorktrees.add(key)
    try {
      const [options, task] = await Promise.all([listWorktreeOptions(environment), verifyTask(config, input)])
      const target = options.targets.find(row => row.id === setupId)
      if (!target || target.projectId !== input.orcaProjectId) {
        throw new Error('Проект недоступен на выбранном хосте. Выберите проект ещё раз.')
      }
      if (parent && !options.parents.some(row => row.id === parent && row.hostId === target.hostId &&
        (row.projectId === target.projectId || Boolean(target.repoId && row.repoId === target.repoId)))) {
        throw new Error('Родительское дерево должно быть на выбранном хосте и в том же проекте.')
      }
      let sourceReference = source
      if (/^#\d+$/.test(source)) {
        const match = /^github:([\w.-]+\/[\w.-]+)$/.exec(target.projectId)
        if (!match) throw new Error('Для этого проекта укажите полную ссылку на задачу или PR.')
        sourceReference = 'https://github.com/' + match[1] + '/issues/' + source.slice(1)
      }
      const prompt = input?.includeTask === true ? taskMessage(task, instruction, input.excerpt) : instruction
      if (Buffer.byteLength(prompt) > 60_000) throw new Error('Первое сообщение слишком длинное для отправки через Orca CLI.')
      if (scope(config) !== scope(await requireConnection())) throw new Error('Подключение Kaneo изменилось.')
      signal.throwIfAborted()
      if (Date.now() - started > 27_000) {
        throw new Error('Проверка заняла слишком много времени. Создание не запускалось, повторите попытку.')
      }
      const { worktreeId, branch: created, message, promptDelivered } = await createOrcaWorktree({
        environment, setupId, name, branch, base, parent, note, setup, source: sourceReference,
        agent, model, effort, surface, prompt, activate: input?.activate === true
      })
      const storageKey = treeKey(accountScope(config), input.projectId, input.taskId)
      // Не повторяем создание при ошибке локального хранилища.
      const saved = await change(() => rememberTree(orca.storage, storageKey, {
        id: worktreeId, environment, branch: created,
      })).then(() => true, () => false)
      return { worktreeId, branch: created, promptDelivered, message: saved ? message : message + ' Не удалось сохранить связь с задачей.' }
    } catch (error) {
      if (error instanceof OutcomeUnknown) return { unconfirmed: true as const, message: error.message }
      throw error
    } finally {
      pendingWorktrees.delete(key)
    }
  })
  orca.panels.handle('state', async () => publicState(await connection()))
  orca.panels.handle('connect', input => change(async () => {
    const config = {
      apiUrl: normalizeApiUrl(requiredText(input?.apiUrl, 'Адрес API')),
      webUrl: normalizeWebUrl(requiredText(input?.webUrl, 'Адрес Kaneo')),
      apiKey: requiredText(input?.apiKey, 'API-ключ')
    }
    const identity = await checkConnection(config)
    const next = {...config, connectionId: randomUUID(), userId: identity.id, account: identity.name, projectId: ''}
    await orca.secrets.set(secretName, JSON.stringify(next))
    catalog = null
    boardPages.clear()
    columns.clear()
    boardAvatars = undefined
    orca.panels.post('connection.changed', {})
    return publicState(next)
  }))
  orca.panels.handle('disconnect', () => change(async () => {
    await orca.secrets.delete(secretName)
    catalog = null
    boardPages.clear()
    columns.clear()
    boardAvatars = undefined
    orca.panels.post('connection.changed', {})
    return publicState(null)
  }))
  orca.panels.handle('projects', async (_, { signal }) => {
    let warning = ''
    const result = await projects(await requireConnection(), true, message => { warning = message }, signal)
    return { projects: result, ...(warning ? { warning } : {}) }
  })
  orca.panels.handle('selectProject', input => change(async () => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId,'Проект'))
    const next = {...config, projectId: project.id}
    await orca.secrets.set(secretName, JSON.stringify(next))
    return publicState(next)
  }))
  orca.panels.handle('tasks', async (input, { signal }) => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId,'Проект'))
    const pageScope = JSON.stringify([scope(config), project.id])
    if (input.cursor !== undefined) return boardPages.tasks(pageScope, requiredText(input.cursor, 'Курсор'))
    const { tasks, columns: projectColumns, includeSubtasks } = await listBoard(config, project.id, signal)
    signal.throwIfAborted()
    for (const column of projectColumns) columns.set(JSON.stringify([scope(config), project.id, column.id]), column.name)
    const images = new Map<string, string>()
    const rows = tasks.map(task => {
      if (task.bucket === 'backlog') columns.set(JSON.stringify([scope(config), project.id, task.status]), task.statusName)
      const assigneeImage = kaneoAvatarUrl(config, task.assigneeImage)
      if (assigneeImage) images.set(JSON.stringify([task.id, task.assigneeId]), assigneeImage)
      return { ...row(task, project, config.userId), ...(assigneeImage ? { assigneeImage } : {}) }
    })
    boardAvatars = { scope: JSON.stringify([scope(config), project.id]), images }
    return boardPages.tasks(pageScope, { tasks: rows, columns: projectColumns, includeSubtasks })
  })
  orca.panels.handle('taskRelations', async (input, { signal }) => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId, 'Проект'))
    const pageScope = JSON.stringify([scope(config), project.id])
    if (input.cursor !== undefined) return boardPages.taskRelations(pageScope, requiredText(input.cursor, 'Курсор'))
    return boardPages.taskRelations(pageScope, { relations: await listTaskRelations(config, project.id, signal) })
  })
  orca.panels.handle('avatar', async (input, { signal }) => {
    const config = await requireConnection()
    return { src: await readAvatar(config, requiredText(input?.url, 'Аватар'), signal) }
  })
  orca.panels.handle('detail', async (input, { signal }) => ({
    task: await card(await requireConnection(), requiredText(input?.projectId,'Проект'), input?.taskId, signal)
  }))
  orca.panels.handle('taskSupplement', async (input, { signal }) => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId, 'Проект'))
    const taskId = requiredText(input?.taskId, 'Задача')
    await getTaskSummary(config, project.id, taskId, signal)
    const knownProjects = await projects(config)
    const workspaceProjects = new Map(knownProjects.filter(row => row.workspaceId === project.workspaceId)
      .map(row => [row.id, row]))
    const prefix = [scope(config), project.id]
    const statusNames = new Map<string, string>()
    for (const [key, name] of columns) {
      const [connectionId, projectId, status] = JSON.parse(key) as [string, string, string]
      if (connectionId === prefix[0] && projectId === prefix[1]) statusNames.set(status, name)
    }
    let activityWarning = ''
    const [activity, references] = await Promise.all([
      loadActivity(config, taskId, project.workspaceId, { id: config.userId, name: config.account }, statusNames,
        message => { activityWarning = message }, signal)
        .catch(() => null),
      getRelatedTasks(config, taskId, signal).then(rows => rows.flatMap(({ number, ...reference }) => {
        const owner = workspaceProjects.get(reference.projectId)
        if (!owner) return []
        return [{ ...reference, key: number == null ? reference.taskId : owner.slug + '-' + number }]
      })).catch(() => null),
    ])
    signal.throwIfAborted()
    return { activity, references, ...(activityWarning ? { activityWarning } : {}) }
  })
  orca.panels.handle('branchPattern', async input => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId, 'Проект'))
    const manual = (await projectLinks(config)).find(link => link.kaneoId === project.id)?.pattern
    return manual ? { pattern: '', manual } : { pattern: await getBranchPattern(config, project.id) }
  })
  async function copyToClipboard(text: string, signal: AbortSignal) {
    if (process.platform !== 'darwin') throw new Error('Системное копирование недоступно.')
    await new Promise<void>((resolve, reject) => {
      const child = execFile('/usr/bin/pbcopy', [], { signal, timeout: 5000 }, error => {
        if (error) reject(new Error('Не удалось скопировать текст.'))
        else resolve()
      })
      const stdin = child.stdin!
      stdin.on('error', () => reject(new Error('Не удалось скопировать текст.')))
      stdin.end(text, 'utf8')
    })
    return { copied: true as const }
  }
  orca.panels.handle('copyLink', async (input, { signal }) => {
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId, 'Проект'))
    const url = taskWebUrl(config.webUrl, project.workspaceId, project.id, requiredText(input?.taskId, 'Задача'))
    return copyToClipboard(url, signal)
  })
  orca.panels.handle('copyText', async (input, { signal }) => {
    await requireConnection()
    const text = input?.text
    if (typeof text !== 'string' || !text || Buffer.byteLength(text) > 1024 * 1024) {
      throw new Error('Не удалось скопировать текст. Допустимый размер — до 1 МБ.')
    }
    return copyToClipboard(text, signal)
  })
  orca.panels.handle('chats', async () => {
    await requireConnection()
    const supported = await supportsChatSend()
    return { supported, groups: supported ? await listChatGroups() : [] }
  })
  orca.panels.handle('sendChat', async (input, { signal }) => {
    const config = await requireConnection()
    const instruction = requiredText(input?.instruction, 'Поручение')
    const chatId = requiredText(input?.chatId, 'Чат')
    if (instruction.length > 4000) throw new Error('Поручение должно быть не длиннее 4000 символов.')
    if (instruction.includes('\0')) throw new Error('Проверьте текст поручения.')
    if (pendingChats.has(chatId)) throw new Error('В этот чат уже отправляется поручение.')
    pendingChats.add(chatId)
    try {
      if (!await supportsChatSend()) throw new Error('Обновите Orca до версии с командой agent send.')
      const [task, groups] = await Promise.all([verifyTask(config, input), listChatGroups()])
      const target = groups.find(group => group.id === input.orcaProjectId)
      if (!target?.chats.some(chat => chat.id === chatId)) {
        throw new Error('Чат больше недоступен в этом проекте. Выберите чат ещё раз.')
      }
      const message = taskMessage(task, instruction, input.excerpt)
      if (Buffer.byteLength(message) > 60_000) throw new Error('Сообщение слишком длинное для Orca CLI.')
      if (scope(config) !== scope(await requireConnection())) throw new Error('Подключение изменилось. Откройте карточку ещё раз.')
      signal.throwIfAborted()
      return await sendChat(chatId, message)
    } catch (error) {
      if (error instanceof OutcomeUnknown) return { unconfirmed: true as const, message: error.message }
      throw error
    } finally {
      pendingChats.delete(chatId)
    }
  })
}
