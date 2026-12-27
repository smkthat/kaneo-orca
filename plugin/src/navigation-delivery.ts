/** In-memory, single-receiver delivery. A CLI exit or a broadcast alone cannot finish a command. */
import { randomUUID } from 'node:crypto'
import type { NavigationIntent, NavigationOffer, NavigationTarget } from './protocol.ts'

type Pending = {
  intent: NavigationIntent
  controller: AbortController
  finish(delivered: boolean): void
  panel?: string
  target?: NavigationTarget
  offered?: string
}

export function createDelivery(options: {
  resolve(intent: NavigationIntent, signal: AbortSignal): Promise<NavigationTarget>
  open(signal: AbortSignal): Promise<void>
  probe(): void
  accepted?(target: NavigationTarget): void
  deadline?: number
}) {
  let pending: Pending | undefined

  async function check(ticket: Pending, receiver?: AbortSignal) {
    const cancelled = () => ticket.finish(false)
    receiver?.throwIfAborted()
    receiver?.addEventListener('abort', cancelled, { once: true })
    try {
      const next = await options.resolve(ticket.intent, ticket.controller.signal)
      ticket.controller.signal.throwIfAborted()
      const old = ticket.target
      if (!old || old.connectionId !== next.connectionId || old.focus !== next.focus ||
          old.revision !== next.revision || old.mode !== next.mode || old.warning !== next.warning) {
        throw new Error('Контекст изменился.')
      }
      if (old.warning && (old.entries.length !== next.entries.length || old.entries.some((entry, index) =>
        entry.projectId !== next.entries[index].projectId || entry.taskId !== next.entries[index].taskId))) {
        throw new Error('Доступные связи изменились.')
      }
      return next
    } finally {
      receiver?.removeEventListener('abort', cancelled)
    }
  }

  function start(intent: NavigationIntent, signal: AbortSignal) {
    if (pending || signal.aborted) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      const controller = new AbortController()
      const cancel = () => finish(false)
      const timer = setTimeout(cancel, options.deadline ?? 14000)
      const ticket: Pending = { intent, controller, finish }
      pending = ticket
      function finish(delivered: boolean) {
        if (pending !== ticket) return
        pending = undefined
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        controller.abort()
        resolve(delivered)
      }
      signal.addEventListener('abort', cancel, { once: true })
      void (async () => {
        const target = await options.resolve(intent, controller.signal)
        controller.signal.throwIfAborted()
        await options.open(controller.signal)
        controller.signal.throwIfAborted()
        ticket.target = target
        options.probe()
      })().catch(cancel)
    })
  }

  async function ready(panel: string, connection: string, receiver?: AbortSignal): Promise<NavigationOffer | null> {
    const ticket = pending
    if (!panel || !ticket?.target || ticket.panel || ticket.target.connectionId !== connection) return null
    ticket.panel = panel
    try {
      const target = await check(ticket, receiver)
      receiver?.throwIfAborted()
      if (ticket !== pending) return null
      ticket.offered = randomUUID()
      return { id: ticket.offered, intent: ticket.intent, target }
    } catch {
      ticket.finish(false)
      return null
    }
  }

  async function accept(panel: string, connection: string, id: string, receiver?: AbortSignal) {
    const ticket = pending
    if (!id || !ticket?.target || ticket.offered !== id || ticket.panel !== panel ||
        ticket.target.connectionId !== connection) return false
    ticket.offered = undefined
    try {
      const target = await check(ticket, receiver)
      receiver?.throwIfAborted()
      if (ticket !== pending) return false
      options.accepted?.(target)
      ticket.finish(true)
      return true
    } catch {
      ticket.finish(false)
      return false
    }
  }

  return { start, ready, accept, cancel: () => pending?.finish(false) }
}
