import type { ErrorHandler, NotFoundHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ApiErrorResponseSchema, type ApiErrorCode } from '@surto/shared'

export class ApiError extends Error {
  readonly statusCode: ContentfulStatusCode
  readonly code: ApiErrorCode
  readonly details?: unknown

  constructor(
    statusCode: ContentfulStatusCode,
    code: ApiErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof ApiError) {
    const payload = ApiErrorResponseSchema.parse({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
    })
    return c.json(payload, err.statusCode)
  }

  if (err instanceof HTTPException) {
    const status = err.status as ContentfulStatusCode
    const code: ApiErrorCode =
      status === 404
        ? 'NOT_FOUND'
        : status === 409
          ? 'CONFLICT'
          : status === 400
            ? 'BAD_REQUEST'
            : 'INTERNAL_ERROR'
    const payload = ApiErrorResponseSchema.parse({
      error: {
        code,
        message: err.message || 'Error en la solicitud HTTP',
      },
    })
    return c.json(payload, status)
  }

  const payload = ApiErrorResponseSchema.parse({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Error interno del servidor',
    },
  })
  return c.json(payload, 500)
}

export const notFoundHandler: NotFoundHandler = (c) => {
  const payload = ApiErrorResponseSchema.parse({
    error: {
      code: 'NOT_FOUND',
      message: `Ruta no encontrada: ${c.req.method} ${c.req.path}`,
    },
  })
  return c.json(payload, 404)
}
