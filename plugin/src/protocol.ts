import type { ChatGroup, WorktreeTarget, WorktreeParent, CreateWorktreeOptions } from './chat.ts'

export type PanelState = {
  connected: boolean
  apiUrl: string
  webUrl: string
  projectId: string
  account: string
  themeScope?: string
}

export type TaskColumn = { id: string; name: string; icon: string | null; isFinal: boolean; position: number }
export type TaskRelation = { sourceTaskId: string; targetTaskId: string; relationType: string }
export type TaskLabel = { id: string; name: string; color: string }

export type TaskRow = {
  id: string
  key: string
  title: string
  status: string
  statusName: string
  priority: string
  assignee: string
  mine: boolean
  labels: string[]
  bucket?: 'tasks' | 'backlog'
  isSubtask?: boolean
  assigned?: boolean
  assigneeImage?: string
  dueDate?: string | null
  subtaskCounts?: { completed: number; total: number }
  labelDetails?: TaskLabel[]
}

export type TaskCard = TaskRow & { description: string; url: string; number?: number | null; labelsUnavailable?: boolean }
export type ActivityEntry = {
  id: string
  type: string
  author: string
  authorImage: string
  createdAt: string
  body: string
}
export type TaskReference = {
  id: string
  taskId: string
  projectId: string
  key: string
  title: string
  status: string
  completed: boolean
  assigned: boolean
  assignee: string
  kind: 'child' | 'parent' | 'blocked_by' | 'blocks' | 'related'
}
export type TaskSupplement = {
  activity: ActivityEntry[] | null
  references: TaskReference[] | null
  activityWarning?: string
}
export type ProjectRef = { id: string; name: string; slug: string; icon?: string | null; workspaceId: string; workspaceName: string }
export type ProjectLink = { kaneoId: string; orcaId: string; pattern: string }
type Selection = { projectId: string }
type TaskSelection = Selection & { taskId: string }
export type MessageContext = { expectedKey: string; expectedUrl: string; excerpt: string }
type Unconfirmed = { unconfirmed: true; message: string }
export type LinkedTree = {
  id: string; environment: string; branch: string; status: 'available' | 'missing' | 'unknown'
}

declare module 'orca' {
  interface PluginRequests {
    orcaProjects: { output: { projects: { id: string; label: string }[] } }
    projectLinks: { output: { links: ProjectLink[] } }
    saveProjectLink: { input: ProjectLink; output: { links: ProjectLink[] } }
    removeProjectLink: { input: { kaneoId: string }; output: { links: ProjectLink[] } }
    worktreeEnvironments: { output: { environments: { id: string; label: string }[] } }
    worktreeOptions: {
      input: { environment: string };
      output: { targets: WorktreeTarget[]; parents: WorktreeParent[]; agents: { id: string; label: string }[] }
    }
    createWorktree: {
      input: TaskSelection & CreateWorktreeOptions & MessageContext & { includeTask: boolean; orcaProjectId: string };
      output: { branch: string; message: string; worktreeId: string; promptDelivered: boolean } | Unconfirmed
    }
    linkedTrees: { input: TaskSelection; output: { trees: LinkedTree[] } }
    state: { output: PanelState }
    connect: { input: { apiUrl: string; webUrl: string; apiKey: string }; output: PanelState }
    disconnect: { output: PanelState }
    projects: { output: { projects: ProjectRef[]; warning?: string } }
    selectProject: { input: Selection; output: PanelState }
    tasks: { input: Selection & { cursor?: string }; output: { tasks: TaskRow[]; columns: TaskColumn[]; includeSubtasks: boolean; cursor?: string } }
    taskRelations: { input: Selection & { cursor?: string }; output: { relations: TaskRelation[]; cursor?: string } }
    avatar: { input: { url: string }; output: { src: string } }
    detail: { input: TaskSelection; output: { task: TaskCard } }
    taskSupplement: { input: TaskSelection; output: TaskSupplement }
    branchPattern: { input: Selection; output: { pattern: string; manual?: string } }
    copyText: { input: { text: string }; output: { copied: true } }
    copyLink: { input: TaskSelection; output: { copied: true } }
    chats: { output: { supported: boolean; groups: ChatGroup[] } }
    sendChat: { input: TaskSelection & MessageContext & { chatId: string; orcaProjectId: string; instruction: string }; output: { accepted: true; queued: boolean; requestId: string } | Unconfirmed }
  }
}
