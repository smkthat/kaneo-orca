import type { TaskColumn, TaskLabel, TaskRelation, TaskReference } from "./protocol.ts"

export type Config = { apiUrl: string; webUrl: string; apiKey: string }
export type Project = {
  id: string
  name: string
  slug: string
  icon?: string | null
  workspaceId: string
  workspaceName: string
}
export type Task = {
  id: string
  projectId: string
  number: number | null
  title: string
  status: string
  statusName: string
  priority: string
  assigneeId: string | null
  assigneeName: string | null
  dueDate: string | null
  description: string | null
  labels: string[]
  labelDetails: TaskLabel[]
  labelsUnavailable?: boolean
  assigneeImage: string | null
  subtaskCounts?: { completed: number; total: number }
  bucket: 'tasks' | 'backlog'
  isSubtask: boolean
}

function normalizeBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Введите полный адрес Kaneo.')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('В адресе Kaneo недопустимы учётные данные, параметры и фрагменты.')
  }
  const host = url.hostname
  const loopback = host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Используйте HTTPS. HTTP доступен только на localhost.')
  }
  return url.origin + url.pathname.replace(/\/+$/, '')
}

export function normalizeApiUrl(raw: string): string {
  const base = normalizeBaseUrl(raw)
  return new URL(base).pathname.endsWith('/api') ? base : base + '/api'
}

export function normalizeWebUrl(raw: string): string {
  return normalizeBaseUrl(raw)
}

function segment(id: string): string {
  if (!id || id === '.' || id === '..') throw new Error('Некорректный идентификатор Kaneo.')
  return encodeURIComponent(id)
}

export function taskWebUrl(webUrl: string, workspaceId: string, projectId: string, taskId: string): string {
  return normalizeWebUrl(webUrl) + '/dashboard/workspace/' + segment(workspaceId) +
    '/project/' + segment(projectId) + '/task/' + segment(taskId)
}

function badResponse(): never {
  throw new Error('API Kaneo вернул ответ неожиданного формата.')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return badResponse()
  return value as Record<string, unknown>
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : badResponse()
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : badResponse()
}

function nullableString(value: unknown): string | null {
  return value == null ? null : string(value)
}

const httpMessages: Record<number, string> = {
  401: 'Kaneo отклонил API-ключ (401).',
  403: 'Kaneo отказал в доступе. Проверьте ключ и права (403).',
  404: 'Kaneo не нашёл запрошенный ресурс (404).',
  429: 'Слишком много запросов к Kaneo. Повторите позже (429).',
}

export class KaneoHttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super(httpMessages[status] ?? 'Ошибка API Kaneo (HTTP ' + status + ').')
    this.status = status
  }
}

async function read(config: Config, route: string, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted()
  const endpoint = normalizeApiUrl(config.apiUrl) + route
  const key = config.apiKey.trim()
  if (!key || /\s/.test(key)) throw new Error('Введите корректный API-ключ Kaneo.')
  const timeout = AbortSignal.timeout(15_000)
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json', 'x-api-key': key },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch {
    signal?.throwIfAborted()
    throw new Error('Не удалось связаться с API Kaneo. Проверьте адрес и соединение.')
  }
  if (!response.ok) throw new KaneoHttpError(response.status)
  let data: unknown
  try {
    data = await response.json()
  } catch {
    signal?.throwIfAborted()
    return badResponse()
  }
  signal?.throwIfAborted()
  return data
}

export async function checkConnection(config: Config): Promise<{ id: string; name: string }> {
  const result = await read(config, '/auth/get-session')
  if (!result || !record(result).user) throw new Error('Kaneo не подтвердил пользователя API-ключа.')
  const user = record(record(result).user)
  const id = string(user.id)
  if (!id) throw new Error('Kaneo не подтвердил пользователя API-ключа.')
  // В ответе Better Auth session.token может содержать сам ключ.
  return { id, name: string(user.name) }
}

export async function listProjects(config: Config, warning?: (message: string) => void, signal?: AbortSignal): Promise<Project[]> {
  const workspaces = list(await read(config, '/auth/organization/list', signal))
  const projects: Project[] = []
  const failures: unknown[] = []
  for (const workspace of workspaces) {
    try {
      const row = record(workspace)
      const workspaceId = string(row.id)
      const workspaceName = string(row.name)
      const result = await read(config, '/project?' + new URLSearchParams({ workspaceId }), signal)
      const entries = list(result).map(entry => {
        const project = record(entry)
        if (project.workspaceId !== workspaceId) return badResponse()
        return {
          id: string(project.id), name: string(project.name), slug: string(project.slug),
          ...('icon' in project ? { icon: nullableString(project.icon) } : {}), workspaceId, workspaceName,
        }
      })
      projects.push(...entries)
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof KaneoHttpError && (error.status === 401 || error.status === 429)) throw error
      failures.push(error)
    }
  }
  if (failures.length) {
    if (failures.length === workspaces.length) throw failures[0]
    warning?.(`Не удалось загрузить проекты для части рабочих пространств (${failures.length} из ${workspaces.length}).`)
  }
  return projects
}

function labelsFrom(labels: unknown): TaskLabel[] {
  return list(labels).map(value => {
    const label = record(value)
    const name = string(label.name)
    return { id: nullableString(label.id) ?? name, name, color: nullableString(label.color) ?? '' }
  })
}

function countsFrom(value: unknown): Task['subtaskCounts'] {
  if (value == null) return undefined
  const { completed, total } = record(value)
  if (typeof completed === 'number' && typeof total === 'number' &&
      Number.isSafeInteger(completed) && Number.isSafeInteger(total) && completed >= 0 && total >= completed) {
    return { completed, total }
  }
  return undefined
}

function taskFrom(value: unknown, projectId: string, statusName?: string, bucket?: Task['bucket']): Task {
  const row = record(value)
  if (row.projectId !== projectId) return badResponse()
  const status = string(row.status)
  const number = row.number
  if (number !== null && (typeof number !== 'number' || !Number.isInteger(number))) return badResponse()
  const labelDetails = row.labels == null ? [] : labelsFrom(row.labels)
  return {
    id: string(row.id),
    projectId,
    title: string(row.title),
    number,
    status,
    statusName: statusName ?? status,
    priority: string(row.priority),
    assigneeId: nullableString(row.assigneeId ?? row.userId),
    assigneeName: nullableString(row.assigneeName),
    dueDate: nullableString(row.dueDate),
    description: nullableString(row.description),
    labels: labelDetails.map(label => label.name),
    labelDetails,
    assigneeImage: nullableString(row.assigneeImage),
    subtaskCounts: countsFrom(row.subtaskCounts),
    isSubtask: row.isSubtask === true,
    bucket: bucket ?? (status === 'planned' || status === 'archived' ? 'backlog' : 'tasks'),
  }
}

export async function listBoard(config: Config, projectId: string, signal?: AbortSignal) {
  const tasks = new Map<string, Task>()
  const labels = new Map<string, Map<string, TaskLabel>>()
  const columns = new Map<string, TaskColumn>()

  function add(entries: unknown, statusName: string, bucket: Task['bucket']) {
    for (const entry of list(entries)) {
      const task = taskFrom(entry, projectId, statusName, bucket)
      if (!tasks.has(task.id)) tasks.set(task.id, task)
      if (!task.labelDetails.length) continue
      const current = labels.get(task.id) ?? new Map<string, TaskLabel>()
      for (const label of task.labelDetails) current.set(label.id, label)
      labels.set(task.id, current)
    }
  }

  async function load(page: number, relatedPage: number) {
    const query = new URLSearchParams({ page: String(page), relatedPage: String(relatedPage), limit: '100' })
    const result = record(await read(config, '/task/tasks/' + segment(projectId) + '?' + query, signal))
    const board = record(result.data)
    const pagination = record(result.pagination)
    if (board.id !== projectId || pagination.page !== page ||
        (relatedPage > 1 && pagination.relatedPage !== relatedPage)) return badResponse()
    const { totalPages } = pagination
    const relatedTotalPages = pagination.relatedTotalPages ?? 1
    if (typeof totalPages !== 'number' || typeof relatedTotalPages !== 'number' ||
        !Number.isSafeInteger(totalPages) || !Number.isSafeInteger(relatedTotalPages) ||
        totalPages < 0 || relatedTotalPages < 0) return badResponse()

    for (const column of list(board.columns)) {
      const row = record(column)
      const id = string(row.slug ?? row.id)
      const name = string(row.name)
      if (!columns.has(id)) columns.set(id, {
        id, name, icon: nullableString(row.icon), isFinal: row.isFinal === true,
        position: typeof row.position === 'number' && Number.isFinite(row.position) ? row.position : columns.size,
      })
      add(row.tasks, name, 'tasks')
    }
    add(board.plannedTasks, 'Запланировано', 'backlog')
    add(board.archivedTasks, 'Архив', 'backlog')
    return { totalPages, relatedTotalPages, includeSubtasks: board.includeSubtasks !== false }
  }

  // Как в Kaneo: страницы меток отсчитываются отдельно для каждой страницы задач.
  const first = await load(1, 1)
  for (let page = 1; page <= Math.max(first.totalPages, 1); page++) {
    const initial = page === 1 ? first : await load(page, 1)
    for (let related = 2; related <= initial.relatedTotalPages; related++) await load(page, related)
  }
  for (const [id, task] of tasks) {
    task.labelDetails = [...(labels.get(id)?.values() ?? [])]
    task.labels = task.labelDetails.map(label => label.name)
  }

  return { tasks: [...tasks.values()], columns: [...columns.values()].sort((a, b) => a.position - b.position), includeSubtasks: first.includeSubtasks }
}

export async function listTaskRelations(config: Config, projectId: string, signal?: AbortSignal): Promise<TaskRelation[]> {
  let items: unknown[]
  try {
    items = list(await read(config, '/task-relation/project/' + segment(projectId), signal))
  } catch (error) {
    // В Kaneo 2.24 нет маршрута связей проекта. Показываем задачи единым списком.
    if (error instanceof KaneoHttpError && error.status === 404) return []
    throw error
  }
  return items.flatMap(item => {
    const row = record(item)
    return row.relationType === 'subtask'
      ? [{ sourceTaskId: string(row.sourceTaskId), targetTaskId: string(row.targetTaskId), relationType: 'subtask' }]
      : []
  })
}

export async function getTaskSummary(config: Config, projectId: string, taskId: string, signal?: AbortSignal): Promise<Task> {
  const task = taskFrom(await read(config, '/task/' + segment(taskId), signal), projectId)
  if (task.id !== taskId) return badResponse()
  return task
}

export async function getTask(config: Config, projectId: string, taskId: string, signal?: AbortSignal): Promise<Task> {
  const task = await getTaskSummary(config, projectId, taskId, signal)
  try {
    task.labelDetails = labelsFrom(await read(config, '/label/task/' + segment(taskId), signal))
    task.labels = task.labelDetails.map(label => label.name)
  } catch {
    signal?.throwIfAborted()
    task.labelsUnavailable = true
  }
  return task
}

type ActivityActor = { name: string; image: string | null }
type TaskEvent = {
  id: string
  type: string
  userId: string | null
  createdAt: string
  content: string
  externalUserName: string | null
  data: Record<string, unknown> | null
}

export async function getActivity(config: Config, taskId: string, signal?: AbortSignal): Promise<TaskEvent[]> {
  return list(await read(config, '/activity/' + segment(taskId), signal)).map(value => {
    const row = record(value)
    if (row.taskId !== taskId) return badResponse()
    return {
      id: string(row.id), type: string(row.type), userId: nullableString(row.userId),
      createdAt: string(row.createdAt), content: nullableString(row.content) ?? '',
      externalUserName: nullableString(row.externalUserName),
      data: row.eventData && typeof row.eventData === 'object' && !Array.isArray(row.eventData)
        ? record(row.eventData) : null,
    }
  })
}

export async function getComments(config: Config, taskId: string, signal?: AbortSignal) {
  return list(await read(config, '/comment/' + segment(taskId), signal)).map(value => {
    const row = record(value)
    if (row.taskId !== taskId) return badResponse()
    const user = record(row.user)
    return {
      id: string(row.id), userId: string(row.userId), createdAt: string(row.createdAt),
      content: string(row.content), actor: { name: string(user.name), image: nullableString(user.image) },
    }
  })
}

export async function getWorkspaceActors(config: Config, workspaceId: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ organizationId: workspaceId })
  const payload = record(await read(config, '/auth/organization/list-members?' + query, signal))
  const actors = new Map<string, ActivityActor>()
  for (const value of list(payload.members)) {
    const user = record(record(value).user)
    actors.set(string(user.id), { name: string(user.name), image: nullableString(user.image) })
  }
  return actors
}

type RelatedTask = Omit<TaskReference, 'key'> & { number: number | null }

export async function getRelatedTasks(config: Config, taskId: string, signal?: AbortSignal): Promise<RelatedTask[]> {
  return list(await read(config, '/task-relation/' + segment(taskId), signal)).flatMap(value => {
    const row = record(value)
    const source = row.sourceTaskId === taskId
    if (!source && row.targetTaskId !== taskId) return []
    const other = source ? row.targetTask : row.sourceTask
    if (!other) return []
    const task = record(other)
    const type = row.relationType
    if (type !== 'subtask' && type !== 'blocks' && type !== 'related') return []
    const otherId = string(task.id)
    if (otherId === taskId || otherId !== (source ? row.targetTaskId : row.sourceTaskId)) return []
    const kind = type === 'subtask' ? (source ? 'child' : 'parent') :
      type === 'blocks' ? (source ? 'blocks' : 'blocked_by') : 'related'
    return [{
      id: string(row.id), kind, taskId: otherId, projectId: string(task.projectId),
      number: typeof task.number === 'number' ? task.number : null,
      title: string(task.title), status: string(task.status), completed: task.isCompleted === true,
      assigned: Boolean(task.userId), assignee: nullableString(task.assigneeName) ?? '',
    }]
  })
}

export async function getBranchPattern(config: Config, projectId: string) {
  const path = '/project/' + segment(projectId)
  const patterns = await Promise.all(['github', 'gitea', 'gitlab'].map(async provider => {
    try {
      const result = await read(config, '/' + provider + '-integration' + path)
      return result == null ? '' : nullableString(record(result).branchPattern) ?? ''
    } catch { return '' }
  }))
  return patterns.find(Boolean) ?? ''
}
