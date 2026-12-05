import { inject, provide, type InjectionKey } from 'vue'
import type { AppShellContext } from '../composables/useAppShell'

export const APP_SHELL_CONTEXT_KEY: InjectionKey<AppShellContext> = Symbol('AppShellContext')

export function provideAppShellContext(context: AppShellContext): void {
  provide(APP_SHELL_CONTEXT_KEY, context)
}

export function useAppShellContext(): AppShellContext {
  const context = inject(APP_SHELL_CONTEXT_KEY)
  if (!context) {
    throw new Error('useAppShellContext() debe usarse dentro de un árbol provisto por AppShellView')
  }
  return context
}
