import type { CliResponse } from './orca-cli.ts'
import { displayBranch } from './git-ref.ts'

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i
const operation = /^\d{13}-[a-f\d]{32}$/i

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export class OutcomeUnknown extends Error {}

// Повторяем только чтение результата прежней операции. Команды из текста ошибки
// не исполняем, все аргументы берём из исходного запроса.
export async function replayOnce(
  response: CliResponse,
  target: { chatId: string } | 'create' | 'launch',
  replay: (id: string) => Promise<CliResponse>,
) {
  const { code, data } = response.error ?? {}
  // --retry-launch может запустить агента, если у хоста нет записи об операции.
  if (target === 'launch' || response.ok || !code || !data ||
      data.requestSent === false || data.effectsApplied === false) return response
  let id = ''
  if (target === 'create') {
    if (data.retrySafe !== true || object(data.recovery).replayOnly !== true) return response
    id = text(data.requestId)
  } else {
    if (!['runtime_timeout', 'runtime_unavailable', 'operation_unknown'].includes(code)) return response
    id = text(data.orchestrationRequestId)
  }
  if (!uuid.test(id)) return response
  try {
    const result = await replay(id)
    if (target === 'create') {
      worktreeReceipt(result, { agent: '', prompt: '' })
      if (result.result?.requestId && result.result.requestId !== id) return response
    } else if (chatReceipt(result, target.chatId).requestId !== id) return response
    return result
  } catch {
    // Неполная квитанция или отказ при чтении не меняют результат исходной операции.
    return response
  }
}

// В данных восстановления есть исходные аргументы команды, включая поручение.
// Пользователю можно вернуть только идентификаторы из контракта Orca.
function recoveryIds(data: Record<string, unknown>) {
  const requestId = text(data.requestId ?? data.orchestrationRequestId ?? object(data.recovery).requestId)
  const operationId = text(data.operationId)
  return (uuid.test(requestId) ? ' requestId: ' + requestId : '') +
    (operation.test(operationId) || uuid.test(operationId) ? ' operationId: ' + operationId : '')
}

function unconfirmed(response: CliResponse, action: 'send' | 'create', receipt = {}) {
  const { code, data = {}, message } = response.error ?? {}
  const send = action === 'send'
  if (message === 'Setup decision required for this repository') {
    return new Error('Создание отклонено. Выберите запуск или пропуск скрипта подготовки.')
  }
  if (code === 'incompatible_runtime' || code === 'method_not_found') {
    return new Error('Операция недоступна на выбранном хосте. Проверьте версию Orca.')
  }
  const refused = data?.requestSent === false || data?.effectsApplied === false ||
    code === 'invalid_argument' || code === 'forbidden' || code === 'LINEAGE_PARENT_AMBIGUOUS' ||
    code === 'jira_issue_unavailable' || response.result?.status === 'refused' ||
    (send && ['agent_send_refused', 'agent_not_chat', 'agent_not_found', 'agent_unavailable', 'agent_unknown',
      'agent_invalid_id', 'agent_terminal_unsupported', 'agent_send_unkeyed'].includes(code ?? ''))
  if (refused) {
    return new Error(send
      ? 'Orca отклонила отправку. Проверьте доступность чата и текст поручения.'
      : 'Orca отклонила создание рабочего дерева. Проверьте настройки проекта, ветку и источник.')
  }
  const timeout = code === 'runtime_timeout' ? 'Время ожидания истекло. ' : ''
  const hint = send
    ? 'Orca не подтвердила приём сообщения. Проверьте чат перед повторной отправкой.'
    : 'Orca не подтвердила создание. Проверьте рабочие деревья и агента перед повтором.'
  return new OutcomeUnknown(timeout + hint + (recoveryIds(object(data)) || recoveryIds(receipt)))
}

export function chatReceipt(response: CliResponse, id: string) {
  const receipt = object(response.result?.receipt)
  const requestId = text(receipt.requestId)
  if (!response.ok || response.result?.status !== 'accepted' || !uuid.test(requestId) ||
      receipt.orcaSessionId !== id ||
      (receipt.delivery !== 'admitted_queued' && receipt.delivery !== 'admitted_submitted')) {
    throw unconfirmed(response, 'send', receipt)
  }
  return { accepted: true as const, requestId, queued: receipt.delivery === 'admitted_queued' }
}

export function worktreeReceipt(response: CliResponse, options: { agent: string; prompt: string }) {
  const result = response.result ?? {}
  const worktree = object(result.worktree)
  const launch = object(result.launch)
  // The CLI may fail to read the new worktree again after launching the agent.
  const worktreeId = text(worktree.id) || text(launch.worktreeId) || text(result.worktreeId) || text(result.id)
  if (!response.ok || !worktreeId) throw unconfirmed(response, 'create', launch)
  const branch = displayBranch(text(worktree.branch) || text(result.branch))
  let message = branch ? 'Создано рабочее дерево с веткой ' + branch + '.' : 'Рабочее дерево создано. Ветка неизвестна.'
  let chatId = ''
  let promptDelivered = false
  if (options.agent) {
    const outcome = object(launch.outcome)
    if (outcome.kind === 'structured') {
      message += ' Агент запущен в чате.'
      const id = text(outcome.handle).replace(/^orca_session_id:/, '')
      if (uuid.test(id)) chatId = id
    } else if (outcome.kind === 'terminal' || text(result.agentTerminalHandle)) {
      message += ' Агент запущен в терминале.'
    } else {
      message += ' Запуск агента не подтверждён.'
    }
    if (options.prompt) {
      const delivery = object(launch.prompt).outcome
      promptDelivered = delivery === 'journaled' || delivery === 'handed-to-terminal'
      if (delivery === 'journaled') message += ' Чат принял поручение.'
      else if (delivery === 'handed-to-terminal') message += ' Поручение передано терминалу.'
      else if (delivery === 'not-delivered') message += ' Поручение не доставлено.'
      else message += ' Доставка поручения не подтверждена. Проверьте агента перед повтором.' + recoveryIds(launch)
    }
  }
  return { worktreeId, branch, message, promptDelivered, ...(chatId ? { chatId } : {}) }
}
