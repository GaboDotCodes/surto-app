import { z } from 'zod'

/**
 * Alegra IDs are always strings in Surto to support both legacy numeric IDs
 * ("1", "3") and 36-character UUID v7 IDs across all endpoints.
 */
export const AlegraIdSchema = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .pipe(z.string().min(1, 'El identificador de Alegra no puede estar vacío'))

export type AlegraId = z.infer<typeof AlegraIdSchema>
