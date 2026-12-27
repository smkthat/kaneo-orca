import type { BoardViews, TaskCard, TaskColumn, TaskRow, WorkflowQuery } from './protocol.ts'

export function defaultQuery(): WorkflowQuery {
  return {
    text: '', scope: 'tasks', mine: false, statuses: [], assigneeIds: [], priorities: [], labelIds: [],
    due: 'any', sort: 'priority', quick: 'all',
  }
}

export function startupView(board: BoardViews) {
  const view = board.views.find(item => item.id === board.defaultId)
  return { activeId: view?.id ?? '', query: { ...(view?.query ?? board.query), text: '' } }
}

export function selectView(board: BoardViews, activeId: string, id: string) {
  const view = id !== activeId && board.views.find(item => item.id === id)
  return view ? { activeId: view.id, query: view.query } : {
    activeId: '', query: { ...defaultQuery(), scope: 'all' as const },
  }
}

/** Undefined means the focus check is still pending. An empty array is a verified empty result. */
export function withTree(query: WorkflowQuery, tree: string[] | null | undefined): WorkflowQuery {
  return tree === null && query.quick === 'activeTree' ? { ...query, quick: 'all' } : query
}

/** A denied label endpoint can add evidence but cannot prove a label was removed. */
export function refreshTask(row: TaskRow, fresh: TaskCard, columns: TaskColumn[]): TaskRow {
  const { key, number, title, priority, dueDate, mine, assignee, assigneeId, assigned, assigneeImage,
    status, statusName, bucket, labelsUnavailable } = fresh
  let { labelDetails, labels } = fresh
  if (labelsUnavailable) {
    const known = [...(row.labelDetails ?? []), ...(labelDetails ?? [])]
    labelDetails = [...new Map(known.map(label => [label.id, label])).values()]
    labels = [...new Set([...row.labels, ...labels])]
  }
  return {
    ...row, key, number, title, priority, dueDate, mine, assignee, assigneeId, assigned, assigneeImage,
    labelDetails, labels, labelsUnavailable,
    ...(columns.some(column => column.id === status) ? { status, statusName, bucket } : {}),
  }
}
