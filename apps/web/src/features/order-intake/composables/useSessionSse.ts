import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import {
  ORDER_INTAKE_SSE_EVENT_TYPES,
  type OrderIntakeSyncProgressEvent,
  type SseConnectionStatus,
} from '@surto/shared'
import { useOrderIntakeCacheSync } from '@/queries/useOrderIntakeQueries'

const SSE_FALLBACK_RECONNECT_MS = 2_000

export interface UseSessionSseResult {
  connectionStatus: Ref<SseConnectionStatus>
  latestSyncProgress: Ref<OrderIntakeSyncProgressEvent | null>
}

export function useSessionSse(
  sessionId: MaybeRefOrGetter<string | null>,
): UseSessionSseResult {
  const cacheSync = useOrderIntakeCacheSync()
  const connectionStatus = ref<SseConnectionStatus>('disconnected')
  const latestSyncProgress = ref<OrderIntakeSyncProgressEvent | null>(null)

  let activeCleanup: (() => void) | null = null

  const stop = watch(
    () => toValue(sessionId),
    (id, _prev, onCleanup) => {
      latestSyncProgress.value = null
      if (!id) {
        connectionStatus.value = 'disconnected'
        return
      }

      if (typeof globalThis.EventSource === 'undefined') {
        connectionStatus.value = 'disconnected'
        return
      }

      const url = cacheSync.getEventsUrl(id)
      let closed = false
      let hasConnectedOnce = false
      let needsReconnectResync = false
      let source: EventSource | null = null
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null

      const cleanupSource = () => {
        if (!source) return
        source.close()
        source = null
      }

      const handleRawData = (rawData: string) => {
        if (closed) return
        const event = cacheSync.parseEvent(rawData)
        if (!event) return

        if (event.type === 'line_updated') {
          cacheSync.applyLineUpdate(event.sessionId, event.line, event.removedLineId)
        } else if (event.type === 'sync_progress') {
          latestSyncProgress.value = event
          cacheSync.applySyncProgress(event)
        } else if (event.type === 'invoice_matched') {
          cacheSync.applyInvoiceMatched(event.sessionId)
        }
      }

      const connect = () => {
        if (closed) return
        cleanupSource()
        connectionStatus.value = hasConnectedOnce ? 'reconnecting' : 'connecting'

        const nextSource = new globalThis.EventSource(url)
        source = nextSource

        const onTypedMessage = (event: Event) => {
          if (closed) return
          const messageEvent = event as MessageEvent<string>
          if (typeof messageEvent.data === 'string') {
            handleRawData(messageEvent.data)
          }
        }

        for (const eventType of ORDER_INTAKE_SSE_EVENT_TYPES) {
          nextSource.addEventListener(eventType, onTypedMessage)
        }
        nextSource.onmessage = onTypedMessage

        nextSource.onopen = () => {
          if (closed) return
          const isReconnect = hasConnectedOnce && needsReconnectResync
          hasConnectedOnce = true
          needsReconnectResync = false
          connectionStatus.value = 'connected'
          if (isReconnect) {
            cacheSync.resyncSession(id)
          }
        }

        nextSource.onerror = () => {
          if (closed) return
          if (hasConnectedOnce) {
            needsReconnectResync = true
          }
          connectionStatus.value = 'reconnecting'

          if (nextSource.readyState === globalThis.EventSource.CLOSED) {
            cleanupSource()
            if (!reconnectTimer) {
              reconnectTimer = setTimeout(() => {
                reconnectTimer = null
                connect()
              }, SSE_FALLBACK_RECONNECT_MS)
            }
          }
        }
      }

      connect()

      const teardown = () => {
        closed = true
        if (reconnectTimer) {
          clearTimeout(reconnectTimer)
          reconnectTimer = null
        }
        cleanupSource()
        connectionStatus.value = 'disconnected'
      }

      activeCleanup = teardown

      onCleanup(() => {
        teardown()
        if (activeCleanup === teardown) {
          activeCleanup = null
        }
      })
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    stop()
    activeCleanup?.()
    activeCleanup = null
  })

  return {
    connectionStatus,
    latestSyncProgress,
  }
}
