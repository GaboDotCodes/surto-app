import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { ZodTypeAny } from 'zod'
import { ApiError } from './error-handler.js'

export function validate<Target extends keyof ValidationTargets, Schema extends ZodTypeAny>(
  target: Target,
  schema: Schema,
) {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      const firstIssue = result.error.issues[0]
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        firstIssue?.message ?? 'Datos de entrada inválidos',
        result.error.flatten(),
      )
    }
  })
}
