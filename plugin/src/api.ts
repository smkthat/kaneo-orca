export type Config = { apiUrl: string; webUrl: string; apiKey: string }
export type Project = {
  id: string
  name: string
  slug: string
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

function httpError(status: number): Error {
  if (status === 401) return new Error('Kaneo отклонил API-ключ (401).')
  if (status === 403) return new Error('Kaneo отказал в доступе. Проверьте ключ и права (403).')
  if (status === 404) return new Error('Kaneo не нашёл запрошенный ресурс (404).')
  if (status === 429) return new Error('Слишком много запросов к Kaneo. Повторите позже (429).')
  return new Error('Ошибка API Kaneo (HTTP ' + status + ').')
}

async function read(config: Config, route: string): Promise<unknown> {
  const endpoint = normalizeApiUrl(config.apiUrl) + route
  const key = config.apiKey.trim()
  if (!key || /\s/.test(key)) throw new Error('Введите корректный API-ключ Kaneo.')
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json', 'x-api-key': key },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new Error('Не удалось связаться с API Kaneo. Проверьте адрес и соединение.')
  }
  if (!response.ok) throw httpError(response.status)
  try {
    return await response.json()
  } catch {
    return badResponse()
  }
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

export async function listProjects(config: Config): Promise<Project[]> {
  const workspaces = list(await read(config, '/auth/organization/list'))
  const projects: Project[] = []
  for (const workspace of workspaces) {
    const row = record(workspace)
    const workspaceId = string(row.id)
    const workspaceName = string(row.name)
    const result = await read(config, '/project?' + new URLSearchParams({ workspaceId }))
    for (const entry of list(result)) {
      const project = record(entry)
      if (project.workspaceId !== workspaceId) return badResponse()
      projects.push({ id: string(project.id), name: string(project.name), slug: string(project.slug), workspaceId, workspaceName })
    }
  }
  return projects
}

function labelNames(labels: unknown): string[] {
  return list(labels).map(label => string(record(label).name))
}

function taskFrom(value: unknown, projectId: string, statusName?: string): Task {
  const row = record(value)
  if (row.projectId !== projectId) return badResponse()
  const status = string(row.status)
  const number = row.number
  if (number !== null && (typeof number !== 'number' || !Number.isInteger(number))) return badResponse()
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
    labels: row.labels == null ? [] : labelNames(row.labels),
  }
}

export async function listTasks(config: Config, projectId: string): Promise<Task[]> {
  const tasks = new Map<string, Task>()
  let page = 1
  let relatedPage = 1
  for (;;) {
    const query = new URLSearchParams({ page: String(page), relatedPage: String(relatedPage) })
    const result = record(await read(config, '/task/tasks/' + segment(projectId) + '?' + query))
    const board = record(result.data)
    const pagination = record(result.pagination)
    if (board.id !== projectId) return badResponse()
    const totalPages = pagination.totalPages
    const relatedTotalPages = pagination.relatedTotalPages ?? 1
    for (const count of [totalPages, relatedTotalPages]) {
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return badResponse()
    }
    // Проверяем продвижение, чтобы сервер не возвращал первую страницу повторно.
    if (pagination.page !== page || (relatedPage > 1 && pagination.relatedPage !== relatedPage)) return badResponse()
    function add(entries: unknown, statusName: string) {
      for (const entry of list(entries)) {
        const task = taskFrom(entry, projectId, statusName)
        if (!tasks.has(task.id)) tasks.set(task.id, task)
      }
    }
    for (const column of list(board.columns)) {
      const row = record(column)
      add(row.tasks, string(row.name))
    }
    add(board.plannedTasks, 'Запланировано')
    add(board.archivedTasks, 'Архив')
    if (page >= Number(totalPages) && relatedPage >= Number(relatedTotalPages)) break
    if (page < Number(totalPages)) page++
    if (relatedPage < Number(relatedTotalPages)) relatedPage++
  }
  return [...tasks.values()]
}

export async function getTask(config: Config, projectId: string, taskId: string): Promise<Task> {
  const id = segment(taskId)
  const task = taskFrom(await read(config, '/task/' + id), projectId)
  if (task.id !== taskId) return badResponse()
  task.labels = labelNames(await read(config, '/label/task/' + id))
  return task
}
