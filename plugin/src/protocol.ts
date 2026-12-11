import type { ChatGroup, WorktreeTarget, WorktreeParent, CreateWorktreeOptions } from './chat.ts'

export type PanelState = {
  connected: boolean
  apiUrl: string
  webUrl: string
  projectId: string
  account: string
  themeScope?: string
}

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
}

export type TaskCard = TaskRow & { description: string; url: string }
export type ProjectRef = { id: string; name: string; slug: string; workspaceId: string; workspaceName: string }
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
    tasks: { input: Selection; output: { tasks: TaskRow[] } }
    detail: { input: TaskSelection; output: { task: TaskCard } }
    copyLink: { input: TaskSelection; output: { copied: true } }
    chats: { output: { supported: boolean; groups: ChatGroup[] } }
    sendChat: { input: TaskSelection & { chatId: string; instruction: string }; output: { accepted: true } }
  }
}
