import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBarcodeScannerListener } from './useBarcodeScannerListener'

function dispatchKey(key: string, target: EventTarget = window, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}

describe('useBarcodeScannerListener', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('captures rapid barcode gun bursts ending in Enter and cleans up on scope dispose', () => {
    const onScan = vi.fn()
    const scope = effectScope()

    scope.run(() => {
      useBarcodeScannerListener({ onScan })
    })

    for (const ch of '7702057011234') {
      dispatchKey(ch)
      vi.advanceTimersByTime(15)
    }
    const enterEvent = dispatchKey('Enter')

    expect(enterEvent.defaultPrevented).toBe(true)
    expect(onScan).toHaveBeenCalledTimes(1)
    expect(onScan).toHaveBeenCalledWith('7702057011234')

    // After scope dispose, listener is removed
    scope.stop()
    for (const ch of '7709999999999') {
      dispatchKey(ch)
      vi.advanceTimersByTime(10)
    }
    dispatchKey('Enter')
    expect(onScan).toHaveBeenCalledTimes(1)
  })

  it('does not interfere when focus or event target is inside an editable field', () => {
    const onScan = vi.fn()
    const scope = effectScope()

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    scope.run(() => {
      useBarcodeScannerListener({ onScan })
    })

    for (const ch of '7702057011234') {
      dispatchKey(ch, input)
      vi.advanceTimersByTime(10)
    }
    const enterEvent = dispatchKey('Enter', input)

    expect(enterEvent.defaultPrevented).toBe(false)
    expect(onScan).not.toHaveBeenCalled()

    scope.stop()
  })

  it('ignores slow human typing and respects reactive enabled flag', () => {
    const onScan = vi.fn()
    const enabled = ref(true)
    const scope = effectScope()

    scope.run(() => {
      useBarcodeScannerListener({ onScan, enabled, maxIntervalMs: 60 })
    })

    // Slow typing (150ms between keys) should not trigger a scan
    for (const ch of '770123') {
      dispatchKey(ch)
      vi.advanceTimersByTime(150)
    }
    dispatchKey('Enter')
    expect(onScan).not.toHaveBeenCalled()

    // Disabled listener ignores even rapid bursts
    enabled.value = false
    for (const ch of '7702057011234') {
      dispatchKey(ch)
      vi.advanceTimersByTime(10)
    }
    dispatchKey('Enter')
    expect(onScan).not.toHaveBeenCalled()

    scope.stop()
  })
})
