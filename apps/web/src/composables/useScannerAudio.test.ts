import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCANNER_AUDIO_MUTED_STORAGE_KEY, useScannerAudio } from './useScannerAudio'

function createMemoryStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => {
      store.clear()
    },
  }
}

describe('useScannerAudio', () => {
  let memoryStorage: ReturnType<typeof createMemoryStorage>

  beforeEach(() => {
    memoryStorage = createMemoryStorage()
    Object.defineProperty(window, 'localStorage', {
      value: memoryStorage,
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('is a safe no-op when AudioContext is unavailable and persists mute state in localStorage', () => {
    vi.stubGlobal('AudioContext', undefined)
    vi.stubGlobal('webkitAudioContext', undefined)

    const scope = effectScope()
    const audio = scope.run(() => useScannerAudio())!

    expect(audio.isMuted.value).toBe(false)
    expect(() => audio.playNewScan()).not.toThrow()
    expect(() => audio.playRepeatScan()).not.toThrow()
    expect(() => audio.playError()).not.toThrow()

    audio.toggleMute()
    expect(audio.isMuted.value).toBe(true)
    expect(memoryStorage.getItem(SCANNER_AUDIO_MUTED_STORAGE_KEY)).toBe('true')

    scope.stop()

    // New instance reads persisted mute state
    const scope2 = effectScope()
    const audio2 = scope2.run(() => useScannerAudio())!
    expect(audio2.isMuted.value).toBe(true)
    scope2.stop()
  })

  it('plays distinct frequencies for new scan, repeat scan, and error, and silences when muted', () => {
    const frequencies: number[] = []
    const mockClose = vi.fn().mockResolvedValue(undefined)

    class FakeAudioContext {
      currentTime = 0
      destination = {}
      state = 'running'
      resume = vi.fn().mockResolvedValue(undefined)
      close = mockClose
      createOscillator() {
        const osc = {
          type: 'sine',
          frequency: {
            setValueAtTime: (freq: number) => {
              frequencies.push(freq)
            },
          },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }
        return osc
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        }
      }
    }

    vi.stubGlobal('AudioContext', FakeAudioContext)

    const scope = effectScope()
    const audio = scope.run(() => useScannerAudio())!

    audio.playNewScan()
    audio.playRepeatScan()
    audio.playError()

    expect(frequencies).toHaveLength(3)
    expect(new Set(frequencies).size).toBe(3)

    audio.toggleMute()
    audio.playNewScan()
    audio.playRepeatScan()
    audio.playError()
    expect(frequencies).toHaveLength(3)

    scope.stop()
    expect(mockClose).toHaveBeenCalledTimes(1)
  })
})
