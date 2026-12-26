import { getActivity, getComments, getWorkspaceActors, type Config } from './api.ts'
import { kaneoAvatarUrl } from './avatar.ts'
import type { ActivityEntry } from './protocol.ts'

type TaskEvent = Awaited<ReturnType<typeof getActivity>>[number]
const activityNames: Record<string, string> = {
  create: 'Создание задачи',
  created: 'Создание задачи',
  task: 'Создание задачи',
  status_changed: 'Изменение статуса',
  priority_changed: 'Изменение приоритета',
  assignee_changed: 'Изменение исполнителя',
  unassigned: 'Исполнитель снят',
  due_date_changed: 'Изменение срока',
  title_changed: 'Изменение названия',
  description_changed: 'Описание обновлено',
}

function describeActivity(event: TaskEvent, columns: ReadonlyMap<string, string>) {
  const value = (key: string) => {
    const entry = event.data?.[key]
    return typeof entry === 'string' ? entry : ''
  }
  if (event.type === 'status_changed') {
    const before = value('oldStatus')
    const after = value('newStatus')
    if (before && after) return `Статус: ${columns.get(before) ?? before} → ${columns.get(after) ?? after}`
  }
  if (event.type === 'priority_changed') {
    const before = value('oldPriority')
    const after = value('newPriority')
    if (before && after) return `Приоритет: ${before} → ${after}`
  }
  const name = Object.hasOwn(activityNames, event.type) ? activityNames[event.type] : 'Изменение задачи'
  if (['create', 'created', 'task'].includes(event.type)) return name
  return event.content.trim() || name
}

export async function loadActivity(
  config: Config, taskId: string, workspaceId: string,
  currentUser: { id: string; name: string }, columns: ReadonlyMap<string, string>,
  warning?: (message: string) => void, signal?: AbortSignal,
): Promise<ActivityEntry[]> {
  const [events, comments] = await Promise.allSettled([getActivity(config, taskId, signal), getComments(config, taskId, signal)])
  signal?.throwIfAborted()

  const members = new Map<string, { name: string; image: string | null }>()
  const entries = new Map<string, ActivityEntry>()
  const activity = events.status === 'fulfilled' ? events.value : []
  if (comments.status === 'fulfilled') {
    for (const comment of comments.value) {
      members.set(comment.userId, comment.actor)
      entries.set(comment.id, {
        id: comment.id, type: 'comment', author: comment.actor.name, createdAt: comment.createdAt,
        authorImage: kaneoAvatarUrl(config, comment.actor.image), body: comment.content,
      })
    }
  }
  if (!members.has(currentUser.id)) members.set(currentUser.id, { name: currentUser.name, image: null })
  if (activity.some(event => event.userId && !event.externalUserName && !members.has(event.userId))) {
    const directory = await getWorkspaceActors(config, workspaceId, signal).catch(() => undefined)
    signal?.throwIfAborted()
    for (const [id, person] of directory ?? []) if (!members.has(id)) members.set(id, person)
  }

  for (const event of activity) {
    if (event.type === 'comment' && !event.content.trim()) continue
    const author = event.userId ? members.get(event.userId) : undefined
    const existing = entries.get(event.id)
    entries.set(event.id, {
      id: event.id, type: event.type, createdAt: event.createdAt,
      author: event.externalUserName || existing?.author || author?.name || (event.userId ? 'Участник Kaneo' : 'Kaneo'),
      authorImage: event.externalUserName ? '' : existing?.authorImage ?? kaneoAvatarUrl(config, author?.image ?? null),
      body: event.type === 'comment' ? event.content : describeActivity(event, columns),
    })
  }
  if (events.status === 'rejected') {
    if (!entries.size) throw events.reason
    warning?.('Не удалось загрузить события задачи. Показаны только комментарии.')
  } else if (comments.status === 'rejected') {
    if (!entries.size) throw comments.reason
    warning?.('Не удалось загрузить комментарии. История задачи может быть неполной.')
  }
  return [...entries.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}
