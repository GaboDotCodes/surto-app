import { inject, provide, type InjectionKey } from 'vue'
import type { OrderIntakeContext } from '../composables/useOrderIntake'

export const ORDER_INTAKE_CONTEXT_KEY: InjectionKey<OrderIntakeContext> =
  Symbol('OrderIntakeContext')

export function provideOrderIntakeContext(context: OrderIntakeContext): void {
  provide(ORDER_INTAKE_CONTEXT_KEY, context)
}

export function useOrderIntakeContext(): OrderIntakeContext {
  const context = inject(ORDER_INTAKE_CONTEXT_KEY)
  if (!context) {
    throw new Error(
      'useOrderIntakeContext() debe usarse dentro de un árbol provisto por OrderIntakeView',
    )
  }
  return context
}
