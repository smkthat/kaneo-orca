/** Account-scoped worktree index. All reads and publications run on the worker's mutation queue. */
import { randomUUID } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import type { OrcaWorkerApi } from 'orca/worker'
import type { TaskSelection, TreeRef } from './protocol.ts'
import { revision } from './workflow-preferences.ts'

export type Storage = Pick<OrcaWorkerApi['storage'], 'get' | 'set' | 'keys' | 'delete'>
export type TreeGroup = {
  tree: TreeRef | null
  environment: string
  opaqueId: string
  branch: string
  tasks: TaskSelection[]
  primary: TaskSelection | null
  chosen: boolean
}

/** The groups themselves are the reverse index. No secondary file can drift out of date. */
export type TreeIndex = {
  version: 1
  generation: string
  groups: Record<string, TreeGroup>
  removed: Record<string, true>
  origins: Record<string, string>
  sources: Record<string, string>
  labels: Record<string, string>
}

const partSize = 192 * 1024
const maxParts = 27
const maxInflated = 24 * 1024 * 1024
const corrupt = 'Не удалось прочитать локальные связи. Сохранённые данные оставлены без изменений.'
export const rootKey = (account: string) => 'links-v1-' + account
const partKey = (account: string, generation: string, i: number) => rootKey(account) + '-part-' + generation + '-' + i

/** Only a published manifest can make a revision visible. Reject missing or damaged parts. */
export async function loadIndex(storage: Storage, account: string): Promise<TreeIndex> {
  const pointer = await storage.get(rootKey(account))
  if (pointer === null) return { version: 1, generation: '', groups: {}, removed: {}, origins: {}, sources: {}, labels: {} }
  try {
    if (typeof pointer !== 'object' || Array.isArray(pointer)) throw new Error()
    const { generation, parts, checksum } = pointer
    if (typeof generation !== 'string' || !generation || typeof parts !== 'number' ||
        !Number.isInteger(parts) || parts <= 0 || parts > maxParts) throw new Error()
    let encoded = ''
    for (let i = 0; i < parts; i++) {
      const part = await storage.get(partKey(account, generation, i))
      if (typeof part !== 'string' || !part || part.length > partSize) throw new Error()
      encoded += part
    }
    if (revision(encoded) !== checksum) throw new Error()
    const bytes = inflateRawSync(Buffer.from(encoded, 'base64'), { maxOutputLength: maxInflated })
    const data = JSON.parse(bytes.toString()) as TreeIndex
    if (data.version !== 1 || data.generation !== generation ||
        !data.groups || !data.removed || !data.origins || !data.sources || !data.labels) throw new Error()
    return data
  } catch {
    throw new Error(corrupt)
  }
}

/** Collect only unreachable parts from this account. Never delete 0.3.0 records. */
async function collect(storage: Storage, account: string, keep: string) {
  const prefix = rootKey(account) + '-part-'
  for (const key of await storage.keys()) {
    if (key.startsWith(prefix) && !key.startsWith(prefix + keep + '-')) await storage.delete(key)
  }
}

/** Reject both a superseded snapshot and a malformed live pointer. */
export async function currentIndex(storage: Storage, account: string, data: TreeIndex) {
  const pointer = await storage.get(rootKey(account))
  return pointer === null ? data.generation === '' : typeof pointer === 'object' &&
    !Array.isArray(pointer) && pointer.generation === data.generation
}

/** Stage bounded immutable parts and replace the single pointer last. Requires serialized access. */
export async function saveIndex(storage: Storage, account: string, data: TreeIndex, signal?: AbortSignal) {
  const root = rootKey(account)
  if (!await currentIndex(storage, account, data)) {
    throw new Error('Связи изменились. Обновите список.')
  }
  signal?.throwIfAborted()
  await collect(storage, account, data.generation)
  const generation = randomUUID()
  const bytes = Buffer.from(JSON.stringify({ ...data, generation }))
  if (bytes.length > maxInflated) throw new Error('Недостаточно места для связей.')
  const encoded = deflateRawSync(bytes).toString('base64')
  const parts = Math.ceil(encoded.length / partSize)
  if (parts > maxParts) throw new Error('Недостаточно места для связей.')
  try {
    for (let i = 0; i < parts; i++) {
      signal?.throwIfAborted()
      await storage.set(partKey(account, generation, i), encoded.slice(i * partSize, (i + 1) * partSize))
    }
    signal?.throwIfAborted()
    // The opaque source keys let other accounts rule out known foreign records without reading tasks.
    await storage.set(root, { generation, parts, checksum: revision(encoded), sources: Object.keys(data.sources) })
  } catch (error) {
    // A lost reply to the pointer write may mean it committed. Never remove reachable pages.
    const live = await storage.get(root)
    if (live === null || (typeof live === 'object' && !Array.isArray(live) && live.generation === data.generation)) {
      await collect(storage, account, data.generation).catch(() => undefined)
      throw error
    }
    if (typeof live !== 'object' || Array.isArray(live) || live.generation !== generation) throw error
  }
  data.generation = generation
  await collect(storage, account, generation).catch(() => undefined)
}
