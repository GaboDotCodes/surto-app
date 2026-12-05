import { onScopeDispose, ref, type Ref } from 'vue'

export const SCANNER_AUDIO_MUTED_STORAGE_KEY = 'surto:scanner-audio-muted'

export interface ScannerAudioController {
  isMuted: Ref<boolean>
  toggleMute: () => void
  setMuted: (muted: boolean) => void
  playNewScan: () => void
  playRepeatScan: () => void
  playError: () => void
}

type AudioContextConstructor = new () => AudioContext

function resolveAudioContextConstructor(): AudioContextConstructor | undefined {
  if (typeof globalThis === 'undefined') return undefined
  const scope = globalThis as typeof globalThis & {
    AudioContext?: AudioContextConstructor
    webkitAudioContext?: AudioContextConstructor
  }
  return scope.AudioContext ?? scope.webkitAudioContext
}

function resolveStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof window === 'undefined') return null
    const storage = window.localStorage
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return storage
    }
    return null
  } catch {
    return null
  }
}

function readStoredMuted(): boolean {
  try {
    return resolveStorage()?.getItem(SCANNER_AUDIO_MUTED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function persistMuted(muted: boolean): void {
  try {
    resolveStorage()?.setItem(SCANNER_AUDIO_MUTED_STORAGE_KEY, String(muted))
  } catch {
    // Ignore storage quota or security restrictions
  }
}

export function useScannerAudio(): ScannerAudioController {
  const isMuted = ref<boolean>(readStoredMuted())
  let audioCtx: AudioContext | null = null

  const getAudioContext = (): AudioContext | null => {
    if (audioCtx) return audioCtx
    const Ctor = resolveAudioContextConstructor()
    if (!Ctor) return null
    try {
      audioCtx = new Ctor()
      return audioCtx
    } catch {
      return null
    }
  }

  const playTone = (frequency: number, durationSec: number, type: OscillatorType, volume: number) => {
    if (isMuted.value) return
    const ctx = getAudioContext()
    if (!ctx) return

    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void ctx.resume()
      }
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      const start = ctx.currentTime

      oscillator.type = type
      oscillator.frequency.setValueAtTime(frequency, start)

      gain.gain.setValueAtTime(volume, start)
      gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec)

      oscillator.connect(gain)
      gain.connect(ctx.destination)

      oscillator.start(start)
      oscillator.stop(start + durationSec)
    } catch {
      // Gracefully ignore audio errors in restricted environments
    }
  }

  const setMuted = (muted: boolean) => {
    isMuted.value = muted
    persistMuted(muted)
  }

  const toggleMute = () => {
    setMuted(!isMuted.value)
  }

  const playNewScan = () => {
    playTone(880, 0.09, 'sine', 0.14)
  }

  const playRepeatScan = () => {
    playTone(620, 0.065, 'triangle', 0.12)
  }

  const playError = () => {
    playTone(210, 0.18, 'sawtooth', 0.16)
  }

  onScopeDispose(() => {
    if (audioCtx && typeof audioCtx.close === 'function') {
      void audioCtx.close().catch(() => undefined)
      audioCtx = null
    }
  })

  return {
    isMuted,
    toggleMute,
    setMuted,
    playNewScan,
    playRepeatScan,
    playError,
  }
}
