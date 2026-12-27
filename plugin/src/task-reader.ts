/** Read official Kaneo boards and cards independently of the Orca panel transport. */
import { getTask, listBoard, taskWebUrl } from './api.ts'
import type { Config, Project, Task } from './api.ts'
import { kaneoAvatarUrl } from './avatar.ts'
import type { TaskCard, TaskColumn, TaskRow } from './protocol.ts'

type Context = Config & { connectionId: string; userId: string }
type Board = { tasks: TaskRow[]; columns: TaskColumn[]; includeSubtasks: boolean }
type Hints = { names: Map<string, string>; images: Map<string, string> }

/** Use the same key for display and the fresh summary checked before delivery. */
export function taskKey(task: Task, project: Project) {
  return task.number == null ? task.id : project.slug + '-' + task.number
}

/** Map only fields shared by board rows and cards. */
function row(task: Task, project: Project, userId: string): TaskRow {
  return {
    id: task.id, key: taskKey(task, project), number: task.number, assigneeId: task.assigneeId,
    title: task.title, status: task.status, statusName: task.statusName || task.status,
    priority: task.priority, assignee: task.assigneeName || '', mine: task.assigneeId === userId,
    labels: task.labels, isSubtask: task.isSubtask, bucket: task.bucket, assigned: Boolean(task.assigneeId),
    labelDetails: task.labelDetails, dueDate: task.dueDate,
    ...(task.subtaskCounts ? { subtaskCounts: task.subtaskCounts } : {})
  }
}

/** Never reuse a previous assignee's image after reassignment. */
function imageKey(task: Task) {
  return JSON.stringify([task.id, task.assigneeId])
}

/** A reconnect gets a fresh connection ID even for the same project and user. */
function scope(ctx: Context, project: Project) {
  return JSON.stringify([ctx.connectionId, project.id])
}

/** The caller resolves project access. Only display hints survive a read. */
export function createTaskReader() {
  const hints = new Map<string, Hints>()
  let lifetime = new AbortController()

  /** Include any pending project lookup in the same cancellation window as the read. */
  function readSignal(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
  }

  /** Assemble all API pages before publishing a single set of display hints. */
  async function list(ctx: Context, project: Project, signal: AbortSignal, claim = () => true): Promise<Board> {
    const active = readSignal(signal)
    const board = await listBoard(ctx, project.id, active)
    active.throwIfAborted()
    // History can reference columns and backlog states absent from the latest board.
    const names = new Map(statusNames(ctx, project))
    for (const column of board.columns) names.set(column.id, column.name)
    const images = new Map<string, string>()
    const tasks = board.tasks.map(task => {
      if (task.bucket === 'backlog') names.set(task.status, task.statusName)
      const assigneeImage = kaneoAvatarUrl(ctx, task.assigneeImage)
      if (assigneeImage) images.set(imageKey(task), assigneeImage)
      return { ...row(task, project, ctx.userId), ...(assigneeImage ? { assigneeImage } : {}) }
    })
    if (claim()) hints.set(scope(ctx, project), { names, images })
    return { tasks, columns: board.columns, includeSubtasks: board.includeSubtasks }
  }

  /** Always fetch the card. Board hints never override a fresh assignment or status ID. */
  async function get(ctx: Context, project: Project, taskId: string, signal: AbortSignal): Promise<TaskCard> {
    const active = readSignal(signal)
    const task = await getTask(ctx, project.id, taskId, active)
    active.throwIfAborted()
    const display = hints.get(scope(ctx, project))
    const assigneeImage = kaneoAvatarUrl(ctx, task.assigneeImage) || display?.images.get(imageKey(task))
    return {
      ...row(task, project, ctx.userId), ...(assigneeImage ? { assigneeImage } : {}),
      statusName: display?.names.get(task.status) ?? task.statusName ?? task.status,
      ...(task.labelsUnavailable ? { labelsUnavailable: true } : {}),
      description: task.description ?? '',
      url: taskWebUrl(ctx.webUrl, project.workspaceId, project.id, task.id)
    }
  }

  /** Activity history uses the same project-specific status names as the card. */
  function statusNames(ctx: Context, project: Project): ReadonlyMap<string, string> {
    return hints.get(scope(ctx, project))?.names ?? new Map<string, string>()
  }

  /** Invalidate pending responses as well as cached hints on disconnect or reconnect. */
  function clear() {
    lifetime.abort()
    lifetime = new AbortController()
    hints.clear()
  }

  return { list, get, statusNames, clear, readSignal }
}
