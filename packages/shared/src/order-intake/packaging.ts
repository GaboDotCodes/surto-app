import { z } from 'zod'
import { AlegraIdSchema } from '../alegra/id.js'

export const PackagingRuleSchema = z.object({
  id: z.string().min(1),
  packBarcode: z.string().min(1),
  targetBarcode: z.string().min(1),
  alegraItemId: AlegraIdSchema.nullable(),
  unitsPerPack: z.number().int().min(2),
  label: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type PackagingRule = z.infer<typeof PackagingRuleSchema>

export const LinkPackagingRuleInputSchema = z.object({
  targetBarcode: z
    .string()
    .trim()
    .min(1, 'El código de barras del sello no puede estar vacío')
    .max(64, 'El código de barras del sello no puede superar 64 caracteres')
    .optional(),
  unitsPerPack: z
    .number()
    .int('Las unidades por empaque deben ser un entero')
    .min(2, 'Una Regla de Empaque requiere al menos 2 unidades por empaque'),
  label: z
    .string()
    .trim()
    .max(120, 'La etiqueta del empaque no puede superar 120 caracteres')
    .nullable()
    .optional(),
})
export type LinkPackagingRuleInput = z.infer<typeof LinkPackagingRuleInputSchema>

export const PackagingRuleListResponseSchema = z.object({
  rules: z.array(PackagingRuleSchema),
})
export type PackagingRuleListResponse = z.infer<typeof PackagingRuleListResponseSchema>
