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

export type TaskCard = TaskRow & { description: string; url: string; number?: number | null }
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
}
export type ProjectRef = { id: string; name: string; slug: string; icon?: string | null; workspaceId: string; workspaceName: string }
export type ProjectLink = { kaneoId: string; orcaId: string; pattern: string }
type Selection = { projectId: string }
type TaskSelection = Selection & { taskId: string }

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
      input: TaskSelection & Omit<CreateWorktreeOptions, 'reference'> & { includeTask: boolean };
      output: { branch: string }
    }
    state: { output: PanelState }
    connect: { input: { apiUrl: string; webUrl: string; apiKey: string }; output: PanelState }
    disconnect: { output: PanelState }
    projects: { output: { projects: ProjectRef[] } }
    selectProject: { input: Selection; output: PanelState }
    tasks: { input: Selection; output: { tasks: TaskRow[]; columns: TaskColumn[]; includeSubtasks: boolean } }
    taskRelations: { input: Selection; output: { relations: TaskRelation[] } }
    avatar: { input: { url: string }; output: { src: string } }
    detail: { input: TaskSelection; output: { task: TaskCard } }
    taskSupplement: { input: TaskSelection; output: TaskSupplement }
    branchPattern: { input: Selection; output: { pattern: string } }
    copyText: { input: { text: string }; output: { copied: true } }
    copyLink: { input: TaskSelection; output: { copied: true } }
    chats: { output: { supported: boolean; groups: ChatGroup[] } }
    sendChat: { input: TaskSelection & { chatId: string; instruction: string }; output: { accepted: true } }
  }
}
