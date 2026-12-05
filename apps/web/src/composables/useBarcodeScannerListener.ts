import { onScopeDispose, toValue, type MaybeRefOrGetter } from 'vue'

export interface UseBarcodeScannerListenerOptions {
  onScan: (barcode: string) => void
  enabled?: MaybeRefOrGetter<boolean>
  maxIntervalMs?: number
  minLength?: number
}

function isEditableElement(element: EventTarget | null): boolean {
  if (!(element instanceof HTMLElement)) {
    return false
  }
  const tagName = element.tagName.toLowerCase()
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return true
  }
  return element.isContentEditable || element.getAttribute('contenteditable') === 'true'
}

export function useBarcodeScannerListener({
  onScan,
  enabled = true,
  maxIntervalMs = 80,
  minLength = 3,
}: UseBarcodeScannerListenerOptions): void {
  if (typeof window === 'undefined') {
    return
  }

  let buffer = ''
  let lastKeyTime = 0

  const resetBuffer = () => {
    buffer = ''
    lastKeyTime = 0
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!toValue(enabled)) {
      resetBuffer()
      return
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return
    }

    if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
      resetBuffer()
      return
    }

    const now = Date.now()

    if (event.key === 'Escape') {
      resetBuffer()
      return
    }

    if (event.key === 'Enter') {
      const elapsed = lastKeyTime > 0 ? now - lastKeyTime : Number.POSITIVE_INFINITY
      const candidate = buffer.trim()
      resetBuffer()

      if (candidate.length >= minLength && elapsed <= maxIntervalMs) {
        event.preventDefault()
        onScan(candidate)
      }
      return
    }

    if (event.key.length === 1) {
      if (lastKeyTime > 0 && now - lastKeyTime > maxIntervalMs) {
        buffer = ''
      }
      buffer += event.key
      lastKeyTime = now
    }
  }

  window.addEventListener('keydown', handleKeyDown)

  onScopeDispose(() => {
    window.removeEventListener('keydown', handleKeyDown)
    resetBuffer()
  })
}
