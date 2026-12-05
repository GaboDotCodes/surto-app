import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import type { OrderIntakeSyncProgressEvent, SseConnectionStatus } from '@surto/shared'
import { subscribeToSessionEvents } from '@/api/orderIntakeApi'
import { useOrderIntakeCacheSync } from '@/queries/useOrderIntakeQueries'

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

  let activeUnsubscribe: (() => void) | null = null

  const stop = watch(
    () => toValue(sessionId),
    (id, _prev, onCleanup) => {
      latestSyncProgress.value = null
      if (!id) {
        connectionStatus.value = 'disconnected'
        return
      }

      const unsubscribe = subscribeToSessionEvents(id, {
        onEvent: (event) => {
          if (event.type === 'line_updated') {
            cacheSync.applyLineUpdate(event.sessionId, event.line, event.removedLineId)
          } else if (event.type === 'sync_progress') {
            latestSyncProgress.value = event
            cacheSync.applySyncProgress(event)
          } else if (event.type === 'invoice_matched') {
            cacheSync.applyInvoiceMatched(event.sessionId)
          }
        },
        onReconnect: () => {
          cacheSync.resyncSession(id)
        },
        onStatusChange: (status) => {
          connectionStatus.value = status
        },
      })
      activeUnsubscribe = unsubscribe

      onCleanup(() => {
        unsubscribe()
        if (activeUnsubscribe === unsubscribe) {
          activeUnsubscribe = null
        }
      })
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    stop()
    activeUnsubscribe?.()
    activeUnsubscribe = null
  })

  return {
    connectionStatus,
    latestSyncProgress,
  }
}
