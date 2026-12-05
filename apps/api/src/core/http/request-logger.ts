import type { MiddlewareHandler } from 'hono'

export function createRequestLogger(enabled: boolean): MiddlewareHandler {
  return async (c, next) => {
    if (!enabled) {
      await next()
      return
    }

    const start = Date.now()
    await next()
    const elapsedMs = Date.now() - start
    console.info(`[surto-api] ${c.req.method} ${c.req.path} -> ${c.res.status} (${elapsedMs}ms)`)
  }
}
