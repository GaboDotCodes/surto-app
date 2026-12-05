import { inject, provide, type InjectionKey } from 'vue'
import type { SettingsConfigContext } from '../composables/useSettingsConfig'

export const SETTINGS_CONTEXT_KEY: InjectionKey<SettingsConfigContext> = Symbol('SettingsContext')

export function provideSettingsContext(context: SettingsConfigContext): void {
  provide(SETTINGS_CONTEXT_KEY, context)
}

export function useSettingsContext(): SettingsConfigContext {
  const context = inject(SETTINGS_CONTEXT_KEY)
  if (!context) {
    throw new Error('useSettingsContext() debe usarse dentro de un árbol provisto por SettingsView')
  }
  return context
}
