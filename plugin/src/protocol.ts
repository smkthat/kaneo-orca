import type { ChatGroup, WorktreeTarget, WorktreeParent, CreateWorktreeOptions } from './chat.ts'

export type PanelState = {
  connected: boolean
  connectionId: string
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
  number?: number | null
  assigneeId?: string | null
  labelsUnavailable?: boolean
  labels: string[]
  bucket?: 'tasks' | 'backlog'
  isSubtask?: boolean
  assigned?: boolean
  assigneeImage?: string
  dueDate?: string | null
  subtaskCounts?: { completed: number; total: number }
  labelDetails?: TaskLabel[]
}

export type TaskCard = TaskRow & { description: string; url: string }
export type WorkflowQuery = {
  text: string
  scope: 'tasks' | 'backlog' | 'all'
  mine: boolean
  statuses: string[]
  assigneeIds: string[]
  priorities: string[]
  labelIds: string[]
  due: 'any' | 'overdue' | 'today' | 'tomorrow' | 'next7days' | 'none'
  sort: 'priority' | 'dueDate' | 'number'
  quick: 'all' | 'pinned' | 'recent' | 'activeTree'
}
export type SavedView = { id: string; name: string; query: WorkflowQuery }
export type ViewAction =
  | { kind: 'create'; name: string; query: WorkflowQuery }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string }
  | { kind: 'default'; id: string }
export type BoardChange = ViewAction
  | { kind: 'query'; query: WorkflowQuery }
  | { kind: 'favorite'; taskId: string; pinned: boolean }
  | { kind: 'visit'; taskId: string }
export type BoardViews = {
  revision: string; query: WorkflowQuery; views: SavedView[]; defaultId: string; pinned: string[]; recent: string[]
}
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
export type ProjectPair = Pick<ProjectLink, 'kaneoId' | 'orcaId'>
export type LinkCatalog = { links: ProjectLink[]; revision: string }
export type FollowMode = 'ask' | 'follow' | 'stay'
export type WorkflowPreferences = {
  treeLayout: TreeLayout
  mode: FollowMode; overrides: Record<string, FollowMode>; pin: string; dismissed: ProjectPair[]; revision: string
}
export type WorkflowChange =
  | { kind: 'treeLayout'; layout: TreeLayout }
  | { kind: 'mode'; mode: FollowMode }
  | { kind: 'override'; projectId: string; mode: FollowMode | 'inherit' }
  | { kind: 'pin'; projectId: string }
  | ({ kind: 'reset' } & ProjectPair)
export type TreeRef = { environment: string; hostId: string; projectId: string; id: string }
export type ProjectMatch = { kind: 'none' | 'ambiguous' } | ({ kind: 'confirmed' | 'proposal' } & ProjectPair)
export type FocusSnapshot = {
  revision: string; focusEpoch: number; selectionEpoch: number; manualProjectId: string
  tree: TreeRef | null; complete: boolean; match: ProjectMatch
}
export type WorkspaceChoice = ProjectPair & { revision: string; action: 'confirm' | 'dismiss' | 'hide' }
type Selection = { projectId: string }
type ViewScope = Selection & { connectionId: string }
export type TaskSelection = Selection & { taskId: string }
export type NavigationIntent = 'primary' | 'links'
export type NavigationEntry = TaskSelection & { key: string; title: string; primary: boolean }
export type NavigationTarget = {
  connectionId: string; focus: string; revision: string; tree: TreeRef
  mode: 'card' | 'list' | 'search' | 'setup' | 'migrate'
  projectId: string; branch: string; entries: NavigationEntry[]; warning?: string; cursor?: string
}
export type NavigationOffer = { id: string; intent: NavigationIntent; target: NavigationTarget }
export type NavigationGuard = Pick<NavigationTarget, 'connectionId' | 'focus' | 'revision'>
export type MessageContext = { connectionId: string; expectedKey: string; expectedUrl: string; excerpt: string }
type Unconfirmed = { unconfirmed: true; message: string }
export type LinkedTree = {
  id: string; environment: string; branch: string; status: 'available' | 'missing' | 'unknown'
}

export type TreeLayout = 'rows' | 'chips'
export type TreeLink = LinkedTree & {
  tree: TreeRef | null; primary: boolean; unresolved: boolean
  replacements: (TaskSelection & { label: string })[]
}
export type LinkedWork = {
  pendingCheckId?: string; cursor?: string; trees: TreeLink[]; revision: string; complete: boolean; warning?: string; layout: TreeLayout
}
export type TreeChoice = { tree: TreeRef; branch: string; label: string; suggested: boolean }
export type TreeLinksResult = {
  tasks: TaskSelection[]; primary: TaskSelection | null; connectionId: string; revision: string
  complete: boolean; warning?: string; checkedProject?: string
}
type LinkEdit = TaskSelection & { revision: string; edgeId: string }

declare module 'orca' {
  interface PluginPanelEvents {
    'navigation.probe': Record<string, never>
    'boardViews.changed': ViewScope & { revision: string }
    'treeLinks.changed': Record<string, never>
    'workflow.changed': { focusEpoch: number }
  }
  interface PluginRequests {
    navigationReady: { input: { connectionId: string }; output: NavigationOffer | null }
    navigationPage: { input: NavigationGuard & { cursor: string }; output: NavigationTarget }
    navigationAccept: { input: { connectionId: string; id: string }; output: { accepted: boolean } }
    navigationRefresh: { input: NavigationGuard & { intent: NavigationIntent }; output: NavigationTarget }
    navigationEdit: { input: NavigationGuard & TaskSelection & { kind: 'link' | 'primary' }; output: NavigationTarget }
    boardViews: { input: ViewScope; output: BoardViews }
    changeBoardViews: { input: ViewScope & { revision: string; change: BoardChange }; output: BoardViews }
    workspaceContext: { output: FocusSnapshot }
    workspaceChoice: { input: WorkspaceChoice; output: LinkCatalog }
    workflowPreferences: { output: WorkflowPreferences }
    updateWorkflow: { input: { revision: string; change: WorkflowChange }; output: WorkflowPreferences }
    orcaProjects: { output: { projects: { id: string; label: string }[]; warning?: string } }
    projectLinks: { output: LinkCatalog }
    saveProjectLink: { input: ProjectLink & { revision: string }; output: LinkCatalog }
    removeProjectLink: { input: { kaneoId: string; revision: string }; output: LinkCatalog }
    worktreeEnvironments: { output: { environments: { id: string; label: string }[] } }
    worktreeOptions: {
      input: { environment: string };
      output: { targets: WorktreeTarget[]; parents: WorktreeParent[]; agents: { id: string; label: string }[] }
    }
    createWorktree: {
      input: TaskSelection & CreateWorktreeOptions & MessageContext & { includeTask: boolean; orcaProjectId: string };
      output: { branch: string; message: string; worktreeId: string; promptDelivered: boolean } | Unconfirmed
    }
    linkedWork: { input: TaskSelection & { cursor?: string }; output: LinkedWork }
    treeChoices: { input: TaskSelection; output: { choices: TreeChoice[]; warning?: string } }
    linkedTasks: { input: { tree: TreeRef; projectId?: string }; output: TreeLinksResult }
    linkExistingTree: { input: TaskSelection & { tree: TreeRef; revision: string }; output: LinkedWork }
    confirmTreeCheck: { input: TaskSelection & { revision: string; checkId: string }; output: LinkedWork }
    setPrimaryTask: { input: LinkEdit; output: LinkedWork }
    unlinkTaskTree: { input: LinkEdit & { replacement?: TaskSelection }; output: LinkedWork }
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
