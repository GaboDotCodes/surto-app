import type { OrderIntakeSseEvent } from '@surto/shared'

export type SessionEventListener = (event: OrderIntakeSseEvent) => void

export interface SessionEventBus {
  subscribe: (sessionId: string, listener: SessionEventListener) => () => void
  publish: (sessionId: string, event: OrderIntakeSseEvent) => void
  listenerCount: (sessionId?: string) => number
}

export function createSessionEventBus(): SessionEventBus {
  const listenersBySession = new Map<string, Set<SessionEventListener>>()

  const subscribe = (sessionId: string, listener: SessionEventListener): (() => void) => {
    let listeners = listenersBySession.get(sessionId)
    if (!listeners) {
      listeners = new Set()
      listenersBySession.set(sessionId, listeners)
    }
    listeners.add(listener)

    let active = true
    return () => {
      if (!active) return
      active = false
      const current = listenersBySession.get(sessionId)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) {
        listenersBySession.delete(sessionId)
      }
    }
  }

  const publish = (sessionId: string, event: OrderIntakeSseEvent): void => {
    const listeners = listenersBySession.get(sessionId)
    if (!listeners || listeners.size === 0) return

    for (const listener of Array.from(listeners)) {
      try {
        listener(event)
      } catch {
        // Isolate subscriber failures so other listeners and the worker are unaffected
      }
    }
  }

  const listenerCount = (sessionId?: string): number => {
    if (sessionId !== undefined) {
      return listenersBySession.get(sessionId)?.size ?? 0
    }
    let total = 0
    for (const set of listenersBySession.values()) {
      total += set.size
    }
    return total
  }

  return {
    subscribe,
    publish,
    listenerCount,
  }
}
