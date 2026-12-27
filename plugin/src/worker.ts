import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  checkConnection, getBranchPattern, getRelatedTasks, getTaskSummary, listProjects, listTaskRelations,
  normalizeApiUrl, normalizeWebUrl, taskWebUrl
} from './api.ts'
import type { Config, Project } from './api.ts'
import { openKaneoPanel } from './orca-cli.ts'
import { registerActiveTree, type NavigationHost } from './active-tree.ts'
import { readAvatar } from './avatar.ts'
import { registerTaskWorkflow } from './task-workflow.ts'
import { createTaskReader, taskKey } from './task-reader.ts'
import { loadActivity } from './task-activity.ts'
import { OutcomeUnknown } from './orca-receipts.ts'
import { validRef } from './git-ref.ts'
import { taskMessage } from './task-message.ts'
import { registerTreeWorkflow } from './tree-workflow.ts'
import { revision } from './workflow-preferences.ts'
import { readViews } from './board-views.ts'
import { createBoardPages } from './board-pages.ts'
import * as hostCli from './chat.ts'
import type { MessageContext, PanelState } from './protocol.ts'

type Connection = Config & { connectionId: string; userId: string; account: string; projectId: string }
const secretName = 'connection-v1'

function publicState(config: Connection | null): PanelState {
  return {
    connectionId: config?.connectionId ?? '', connected: Boolean(config), apiUrl: config?.apiUrl ?? '', webUrl: config?.webUrl ?? '',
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

let stop: (() => void) | undefined
export default function activate(orca: OrcaWorkerApi) {
  registerHandlers(orca, hostCli, { open: openKaneoPanel, onStop: fn => { stop = fn } })
}
export function deactivate() {
  stop?.()
  stop = undefined
}

export function registerHandlers(orca: OrcaWorkerApi, cli: typeof hostCli,
  navigation?: NavigationHost & { onStop?(fn: () => void): void }) {
  const {
    createOrcaWorktree, listWorktreeEnvironments, listWorktreeOptions, listOrcaProjects,
    listChatGroups, sendChat, supportsChatSend,
  } = cli
  let catalog: { connection: string; projects: Project[]; warning?: string } | null = null
  const boardPages = createBoardPages()
  const taskReader = createTaskReader()
  let boardOrder = 0
  const completedBoards = new Map<string, number>()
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
    if (!refresh && catalog?.connection === key) {
      if (catalog.warning) warn?.(catalog.warning)
      return catalog.projects
    }
    const active = taskReader.readSignal(signal)
    let warning = ''
    const result = await listProjects(config, message => { warning = message }, active)
    active.throwIfAborted()
    catalog = { connection: key, projects: result, warning }
    if (warning) warn?.(warning)
    return result
  }
  async function findProject(config: Connection, id: string, signal?: AbortSignal) {
    const project = (await projects(config, false, undefined, signal)).find(entry => entry.id === id)
    if (!project) throw new Error('Проект недоступен. Обновите список проектов.')
    return project
  }
  /** Bind access checks and cursor reads to the connection active at request time. */
  async function readProject(id: unknown, request: AbortSignal) {
    const signal = taskReader.readSignal(request)
    const config = await requireConnection()
    signal.throwIfAborted()
    const project = await findProject(config, requiredText(id, 'Проект'), signal)
    signal.throwIfAborted()
    return { config, project, signal }
  }

  async function projectViews(input: { projectId: string; connectionId: string }, request: AbortSignal) {
    const { config, project, signal } = await readProject(input?.projectId, request)
    if (!input.connectionId || input.connectionId !== scope(config)) throw new Error('Подключение изменилось. Обновите панель.')
    const result = await readViews(orca.storage, accountScope(config), scope(config), project.id)
    signal.throwIfAborted()
    return result
  }

  orca.panels.handle('boardViews', async (input, { signal }) => (await projectViews(input, signal)).current)
  orca.panels.handle('changeBoardViews', (input, { signal }) => change(async () => {
    const views = await projectViews(input, signal)
    const saved = await views.update(input.revision, input.change)
    const { projectId, connectionId } = input
    if (views.current !== saved) orca.panels.post('boardViews.changed', { projectId, connectionId, revision: saved.revision })
    return saved
  }))

  /** A form belongs to the connection that rendered it, even when two accounts share a task URL. */
  async function formConnection(input: MessageContext) {
    const config = await requireConnection()
    if (!input?.connectionId || input.connectionId !== scope(config)) {
      throw new Error('Подключение изменилось. Откройте карточку ещё раз.')
    }
    return config
  }

  /** Fresh task reads invalidate a stale status item only in the same connection lifetime. */
  async function summary(config: Connection, project: Project, taskId: string, signal: AbortSignal) {
    const task = await getTaskSummary(config, project.id, taskId, signal).catch(error => {
      if (!signal.aborted) active?.unavailable(project.id, taskId)
      throw error
    })
    signal.throwIfAborted()
    active?.checkTask(project.id, task.id, taskKey(task, project))
    return task
  }

  /** Recheck both the project slug and task number before delivering the preview. */
  async function verifyTask(config: Connection, input: MessageContext & { projectId: string; taskId: string }, signal: AbortSignal) {
    const projectId = requiredText(input?.projectId, 'Проект Kaneo')
    const fresh = await projects(config, true, undefined, signal).catch(error => {
      if (!signal.aborted) active?.unavailable()
      throw error
    })
    signal.throwIfAborted()
    active?.checkProjects(fresh)
    const matches = fresh.filter(row => row.id === projectId)
    if (matches.length !== 1) throw new Error('Проект недоступен. Обновите список проектов.')
    const project = matches[0]
    const task = await summary(config, project, requiredText(input?.taskId, 'Задача'), signal)
    const key = taskKey(task, project)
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

  let active: ReturnType<typeof registerActiveTree> | undefined
  const changed = () => active?.refresh()
  const workflow = registerTaskWorkflow<Connection>(orca, cli, {
    changed, connection: requireConnection, account: accountScope, serialize: change, projects, signal: taskReader.readSignal,
  })

  orca.panels.handle('orcaProjects', async () => {
    await requireConnection()
    // Persisted links have no remote environment field. Never mix paired-server IDs into this list.
    const entries = await listOrcaProjects('local')
    return { projects: entries.sort((a, b) => a.label.localeCompare(b.label)) }
  })

  const pendingWorktrees = new Set<string>()
  const pendingChats = new Set<string>()
  const treeWorkflow = registerTreeWorkflow<Connection>(orca, cli, {
    pages: boardPages.linkedWork, summary,
    changed, connection: requireConnection, account: accountScope, serialize: change, projects, signal: taskReader.readSignal,
  })

  if (navigation) {
    active = registerActiveTree(orca, {
      ...navigation, connection, account: accountScope, projects, signal: taskReader.readSignal,
      workflow, trees: treeWorkflow, pages: boardPages.navigation,
    })
    navigation.onStop?.(active.stop)
  }

  async function checkEnvironment(environment: string) {
    if (environment !== 'local' && !(await listWorktreeEnvironments()).some(row => row.id === environment)) {
      throw new Error('Выберите подключённый Orca Server.')
    }
    return environment
  }

  orca.panels.handle('worktreeEnvironments', async () => ({ environments: await listWorktreeEnvironments() }))
  orca.panels.handle('worktreeOptions', async input =>
    listWorktreeOptions(await checkEnvironment(requiredText(input?.environment, 'Окружение'))))
  orca.panels.handle('createWorktree', async (input, request) => {
    const signal = taskReader.readSignal(request.signal)
    const started = Date.now()
    const config = await formConnection(input)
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
    let receipt: Awaited<ReturnType<typeof treeWorkflow.reserve>> | undefined
    try {
      const [options, task] = await Promise.all([listWorktreeOptions(environment), verifyTask(config, input, signal)])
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
      const owner = { environment, projectId: target.projectId, hostId: target.hostId }
      receipt = await treeWorkflow.reserve(config, input, owner)
      if (scope(config) !== scope(await requireConnection())) throw new Error('Подключение Kaneo изменилось.')
      signal.throwIfAborted()
      const { worktreeId, branch: created, message, promptDelivered } = await createOrcaWorktree({
        environment, setupId, name, branch, base, parent, note, setup, source: sourceReference,
        agent, model, effort, surface, prompt, activate: input?.activate === true
      })
      const saved = await treeWorkflow.created(config, input, task.key, {
        id: revision(worktreeId), ...owner,
      }, created, receipt)
      return { worktreeId, branch: created, promptDelivered, message: saved ? message : message + ' Не удалось сохранить связь с задачей.' }
    } catch (error) {
      if (error instanceof OutcomeUnknown) {
        await receipt?.interrupted()
        treeWorkflow.notify()
        return { unconfirmed: true as const, message: error.message }
      }
      if (receipt) {
        await receipt.commit()
        treeWorkflow.notify()
      }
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
    completedBoards.clear()
    taskReader.clear()
    active?.stop()
    changed()
    orca.panels.post('connection.changed', {})
    return publicState(next)
  }))
  orca.panels.handle('disconnect', () => change(async () => {
    await orca.secrets.delete(secretName)
    catalog = null
    boardPages.clear()
    completedBoards.clear()
    taskReader.clear()
    active?.stop()
    changed()
    orca.panels.post('connection.changed', {})
    return publicState(null)
  }))
  orca.panels.handle('projects', async (_, request) => {
    const signal = taskReader.readSignal(request.signal)
    let warning = ''
    const config = await requireConnection()
    try {
      const result = await projects(config, true, message => { warning = message }, signal)
      active?.checkProjects(result)
      return { projects: result, ...(warning ? { warning } : {}) }
    } catch (error) {
      if (!signal.aborted) active?.unavailable()
      throw error
    }
  })
  orca.panels.handle('selectProject', input => change(async () => {
    const epoch = workflow.selectionEpoch()
    const config = await requireConnection()
    const project = await findProject(config, requiredText(input?.projectId,'Проект'))
    const next = {...config, projectId: project.id}
    await orca.secrets.set(secretName, JSON.stringify(next))
    workflow.rememberManual(config, project.id, epoch)
    return publicState(next)
  }))
  orca.panels.handle('tasks', async (input, request) => {
    const order = ++boardOrder
    const { config, project, signal } = await readProject(input?.projectId, request.signal)
    signal.throwIfAborted()
    const pageScope = JSON.stringify([scope(config), project.id])
    if (input.cursor !== undefined) return boardPages.tasks(pageScope, requiredText(input.cursor, 'Курсор'))
    // Both panels receive their own snapshot. Only the newest completed read can update shared state.
    const current = () => order >= (completedBoards.get(pageScope) ?? 0)
    const claim = () => {
      if (!current()) return false
      completedBoards.set(pageScope, order)
      return true
    }
    return treeWorkflow.withBoardRead(async edited => {
      const board = await taskReader.list(config, project, signal, claim).catch(error => {
        if (!signal.aborted && claim()) active?.unavailable(project.id)
        throw error
      })
      signal.throwIfAborted()
      if (current()) {
        active?.checkBoard(project.id, board.tasks)
        await treeWorkflow.importBoard(config, project.id, board.tasks, signal, current, edited)
      }
      signal.throwIfAborted()
      return boardPages.tasks(pageScope, board)
    })
  })
  orca.panels.handle('taskRelations', async (input, request) => {
    const { config, project, signal } = await readProject(input?.projectId, request.signal)
    signal.throwIfAborted()
    const pageScope = JSON.stringify([scope(config), project.id])
    if (input.cursor !== undefined) return boardPages.taskRelations(pageScope, requiredText(input.cursor, 'Курсор'))
    const relations = await listTaskRelations(config, project.id, signal)
    signal.throwIfAborted()
    return boardPages.taskRelations(pageScope, { relations })
  })
  orca.panels.handle('avatar', async (input, { signal }) => {
    const config = await requireConnection()
    return { src: await readAvatar(config, requiredText(input?.url, 'Аватар'), signal) }
  })
  orca.panels.handle('detail', async (input, request) => {
    const { config, project, signal } = await readProject(input?.projectId, request.signal)
    const taskId = requiredText(input?.taskId, 'Задача')
    const task = await taskReader.get(config, project, taskId, signal).catch(error => {
      if (!signal.aborted) active?.unavailable(project.id, taskId)
      throw error
    })
    signal.throwIfAborted()
    active?.checkTask(project.id, taskId, task.key)
    return { task }
  })
  orca.panels.handle('taskSupplement', async (input, request) => {
    const { config, project, signal } = await readProject(input?.projectId, request.signal)
    const taskId = requiredText(input?.taskId, 'Задача')
    await summary(config, project, taskId, signal)
    const knownProjects = await projects(config, false, undefined, signal)
    const workspaceProjects = new Map(knownProjects.filter(row => row.workspaceId === project.workspaceId)
      .map(row => [row.id, row]))
    const statusNames = taskReader.statusNames(config, project)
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
    const manual = (await workflow.linksFor(config)).links.find(link => link.kaneoId === project.id)?.pattern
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
  orca.panels.handle('sendChat', async (input, request) => {
    const signal = taskReader.readSignal(request.signal)
    const config = await formConnection(input)
    const instruction = requiredText(input?.instruction, 'Поручение')
    const chatId = requiredText(input?.chatId, 'Чат')
    if (instruction.length > 4000) throw new Error('Поручение должно быть не длиннее 4000 символов.')
    if (instruction.includes('\0')) throw new Error('Проверьте текст поручения.')
    if (pendingChats.has(chatId)) throw new Error('В этот чат уже отправляется поручение.')
    pendingChats.add(chatId)
    try {
      if (!await supportsChatSend()) throw new Error('Обновите Orca до версии с командой agent send.')
      const [task, groups] = await Promise.all([verifyTask(config, input, signal), listChatGroups()])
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
