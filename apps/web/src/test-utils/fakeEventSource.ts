import { vi } from 'vitest'
import type { OrderIntakeSseEvent } from '@surto/shared'

export class FakeEventSourceInstance {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2

  readonly url: string
  readonly sessionId: string | null
  readyState: number = FakeEventSourceInstance.CONNECTING
  onopen: ((this: EventSource, ev: Event) => unknown) | null = null
  onerror: ((this: EventSource, ev: Event) => unknown) | null = null
  onmessage: ((this: EventSource, ev: MessageEvent) => unknown) | null = null

  private readonly listeners = new Map<string, Set<EventListener>>()
  closed = false

  constructor(url: string) {
    this.url = url
    const match = /\/sessions\/([^/]+)\/events$/.exec(url)
    this.sessionId = match?.[1] ? decodeURIComponent(match[1]) : null

    // Open synchronously on next microtask or immediately when tests trigger open
    queueMicrotask(() => {
      if (!this.closed) {
        this.triggerOpen()
      }
    })
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener)
  }

  close(): void {
    this.closed = true
    this.readyState = FakeEventSourceInstance.CLOSED
  }

  triggerOpen(): void {
    if (this.closed) return
    this.readyState = FakeEventSourceInstance.OPEN
    this.onopen?.call(this as unknown as EventSource, new Event('open'))
  }

  triggerError(closeConnection = false): void {
    if (this.closed) return
    if (closeConnection) {
      this.readyState = FakeEventSourceInstance.CLOSED
    }
    this.onerror?.call(this as unknown as EventSource, new Event('error'))
  }

  emitEvent(event: OrderIntakeSseEvent): void {
    if (this.closed) {
      throw new Error(`FakeEventSource for ${this.url} is closed`)
    }
    const message = new MessageEvent(event.type, {
      data: JSON.stringify(event),
    })
    const listeners = this.listeners.get(event.type)
    if (listeners && listeners.size > 0) {
      for (const listener of listeners) {
        listener(message)
      }
    } else {
      this.onmessage?.call(this as unknown as EventSource, message)
    }
  }
}

export interface FakeEventSourceRegistry {
  instances: FakeEventSourceInstance[]
  getActiveForSession: (sessionId?: string) => FakeEventSourceInstance
  emitEvent: (sessionId: string, event: OrderIntakeSseEvent) => void
  triggerReconnect: (sessionId: string) => void
  restore: () => void
}

export function installFakeEventSource(): FakeEventSourceRegistry {
  const instances: FakeEventSourceInstance[] = []

  class StubEventSource extends FakeEventSourceInstance {
    constructor(url: string | URL) {
      super(String(url))
      instances.push(this)
    }
  }

  vi.stubGlobal('EventSource', StubEventSource as unknown as typeof EventSource)

  const getActiveForSession = (sessionId?: string): FakeEventSourceInstance => {
    const matches = instances.filter(
      (inst) => !inst.closed && (sessionId === undefined || inst.sessionId === sessionId),
    )
    const active = matches[matches.length - 1]
    if (!active) {
      throw new Error(
        `No active FakeEventSource instance found${sessionId ? ` for session ${sessionId}` : ''}`,
      )
    }
    return active
  }

  const emitEvent = (sessionId: string, event: OrderIntakeSseEvent): void => {
    getActiveForSession(sessionId).emitEvent(event)
  }

  const triggerReconnect = (sessionId: string): void => {
    const active = getActiveForSession(sessionId)
    if (active.readyState !== FakeEventSourceInstance.OPEN) {
      active.triggerOpen()
    }
    active.triggerError(false)
    active.triggerOpen()
  }

  return {
    instances,
    getActiveForSession,
    emitEvent,
    triggerReconnect,
    restore: () => {
      vi.unstubAllGlobals()
    },
  }
}
