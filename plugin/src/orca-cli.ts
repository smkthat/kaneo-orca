import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export function cliCommand(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists = existsSync): string {
  const command = env.ORCA_CLI_COMMAND?.trim()
  if (command) return command
  if (env.ORCA_DEV_REPO_ROOT) return 'orca-dev'
  // В Linux обычная команда orca может запустить экранный диктор GNOME.
  if (platform === 'linux') return 'orca-ide'
  const mac = '/Applications/Orca.app/Contents/Resources/bin/orca'
  if (platform === 'darwin' && exists(mac)) return mac
  if (platform === 'win32') {
    // У Windows поиск по имени начинается в текущей папке. Ищем CLI в PATH сами.
    for (const dir of (env.PATH || env.Path || '').split(';')) {
      if (!win32.isAbsolute(dir)) continue
      const path = win32.join(dir, 'orca.exe')
      if (exists(path)) return path
    }
    return ''
  }
  return 'orca'
}

const command = cliCommand(process.platform, process.env)
const unavailable = 'Не удалось запустить Orca CLI. Проверьте установку и ORCA_CLI_COMMAND.'

export async function execute(args: string[], maxBuffer: number, timeout: number, signal?: AbortSignal) {
  // Заметка и текст поручения должны оставаться отдельными аргументами без разбора оболочкой.
  if (!command || (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command))) {
    throw Object.assign(new Error(unavailable), { code: 'ENOENT' })
  }
  return exec(command, args, { timeout, maxBuffer, windowsHide: true, signal })
}

export type CliResponse = {
  ok: boolean
  result?: Record<string, unknown>
  error?: { code?: string; message?: string; data?: Record<string, unknown> }
}

export function parseCliResponse(stdout: unknown): CliResponse {
  if (typeof stdout === 'string') {
    try {
      const value = JSON.parse(stdout.trim())
      if (typeof value?.ok === 'boolean') return value
    } catch {
      // stdout и ошибки JSON.parse могут содержать текст поручения.
    }
  }
  return { ok: false }
}

export function cliFailure(error: unknown): CliResponse {
  const { code, stdout, killed } = (error ?? {}) as { code?: string; stdout?: string; killed?: boolean }
  // execFile включает в message аргументы команды. Никогда не возвращаем исходную ошибку.
  if (['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'EINVAL'].includes(code ?? '')) {
    throw new Error(unavailable)
  }
  if (code === 'E2BIG' || code === 'ERR_INVALID_ARG_VALUE') {
    throw new Error('Orca CLI не запущена. Проверьте длину и содержимое полей.')
  }
  const response = parseCliResponse(stdout)
  if (!response.ok && response.error) return response
  const timeout = (killed && !code) || code === 'ETIMEDOUT'
  return { ok: false, error: { code: timeout ? 'runtime_timeout' : 'invalid_runtime_response' } }
}

export async function run(args: string[], maxBuffer = 1024 * 1024, timeout = 20_000, environment: string | null = 'local', signal?: AbortSignal) {
  try {
    const { stdout } = await execute([...args, ...(environment ? ['--environment', environment] : []), '--json'], maxBuffer, timeout, signal)
    return parseCliResponse(stdout)
  } catch (error) {
    return cliFailure(error)
  }
}

/** Target the local plugin key. Any other CLI result requires manual opening. */
export async function openKaneoPanel(signal: AbortSignal, invoke = run) {
  signal.throwIfAborted()
  const response = await invoke(['plugin', 'open', 'local.kaneo', '--panel', 'kaneo'], 65536, 5000, 'local', signal)
  signal.throwIfAborted()
  if (!response.ok || response.result?.pluginKey !== 'local.kaneo' || response.result?.panelId !== 'kaneo' ||
      response.result?.kind !== 'panel') throw new Error('Откройте панель Kaneo вручную.')
}
