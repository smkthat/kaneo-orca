import { normalizeApiUrl, type Config } from './api.ts'

const avatarMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
const maxAvatarBytes = 512 * 1024

export function kaneoAvatarUrl(config: Config, image: string | null) {
  if (!image) return ''
  const api = normalizeApiUrl(config.apiUrl)
  const relative = image.startsWith('/api/user/avatar/') ? api + image.slice('/api'.length) : image
  const prefix = api + '/user/avatar/'
  if (!relative.startsWith(prefix) || !/^[a-zA-Z0-9_-]+$/.test(relative.slice(prefix.length))) return ''
  return relative
}

export async function readAvatar(config: Config, value: string, abort: AbortSignal) {
  const url = kaneoAvatarUrl(config, value)
  if (!url) return ''
  const signal = AbortSignal.any([abort, AbortSignal.timeout(5_000)])
  const result = await fetch(url, { signal, redirect: 'error', credentials: 'omit' })
  const contentType = result.headers.get('content-type')?.split(';')[0].trim() ?? ''
  if (!result.ok || !avatarMimeTypes.has(contentType) || !result.body ||
      Number(result.headers.get('content-length')) > maxAvatarBytes) {
    await result.body?.cancel()
    return ''
  }

  const reader = result.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxAvatarBytes) {
        await reader.cancel()
        return ''
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }

  return size ? 'data:' + contentType + ';base64,' + Buffer.concat(chunks).toString('base64') : ''
}
