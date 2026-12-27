/** Account-local workspace navigation. Revisions also expire when reconnecting. */
import { createHash, randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import type { FollowMode, ProjectPair, WorkflowChange, WorkflowPreferences } from './protocol.ts'

export function revision(...values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

export function samePair(a: ProjectPair, b: ProjectPair) {
  return a.kaneoId === b.kaneoId && a.orcaId === b.orcaId
}

function isMode(value: unknown): value is FollowMode {
  return value === 'ask' || value === 'follow' || value === 'stay'
}

/** Refuse malformed settings instead of silently turning on automatic navigation. */
export async function preferences(storage: OrcaWorkerApi['storage'], account: string, connection: string): Promise<WorkflowPreferences> {
  const value = await storage.get('workflow-v1-' + account)
  if (value === null) return { mode: 'ask', treeLayout: 'rows', overrides: {}, pin: '', dismissed: [], revision: revision(connection) }
  const saved = value as WorkflowPreferences
  if (!isMode(saved.mode) || typeof saved.pin !== 'string' || typeof saved.revision !== 'string' ||
      !saved.overrides || typeof saved.overrides !== 'object' || Array.isArray(saved.overrides) ||
      !Object.values(saved.overrides).every(isMode) || !Array.isArray(saved.dismissed) ||
      !saved.dismissed.every(pair => typeof pair?.kaneoId === 'string' && typeof pair?.orcaId === 'string')) {
    throw new Error('Не удалось прочитать настройки переключения.')
  }
  return { ...saved, treeLayout: saved.treeLayout === 'chips' ? 'chips' : 'rows', revision: revision(connection, saved.revision) }
}

/** Update only the selected preference. The worker serializes all changes. */
export async function savePreference(
  storage: OrcaWorkerApi['storage'], account: string, connection: string, current: WorkflowPreferences,
  change: WorkflowChange | ({ kind: 'hide' } & ProjectPair),
): Promise<WorkflowPreferences> {
  const next = { ...current, revision: randomUUID() }
  switch (change?.kind) {
    case 'treeLayout':
      if (change.layout !== 'rows' && change.layout !== 'chips') throw new Error('Неизвестный вид списка.')
      next.treeLayout = change.layout
      break
    case 'mode':
      if (!isMode(change.mode)) throw new Error('Неизвестный режим.')
      next.mode = change.mode
      break
    case 'override':
      next.overrides = { ...current.overrides }
      if (change.mode === 'inherit') delete next.overrides[change.projectId]
      else if (isMode(change.mode)) next.overrides = { ...next.overrides, [change.projectId]: change.mode }
      else throw new Error('Неизвестный режим проекта.')
      break
    case 'pin':
      if (typeof change.projectId !== 'string') throw new Error('Не указан проект.')
      next.pin = change.projectId
      break
    case 'hide':
      next.dismissed = [...current.dismissed, { kaneoId: change.kaneoId, orcaId: change.orcaId }]
      break
    case 'reset':
      next.dismissed = current.dismissed.filter(pair => !samePair(pair, change))
      break
    default: throw new Error('Неизвестная настройка.')
  }
  await storage.set('workflow-v1-' + account, next)
  return { ...next, revision: revision(connection, next.revision) }
}
