import { z } from 'zod'
import { AlegraIdSchema } from './id.js'

const CoercedNumberSchema = z
  .union([z.number(), z.string()])
  .transform((value) => (typeof value === 'number' ? value : Number(value.trim())))
  .pipe(z.number().finite('El valor numérico de Alegra no es válido'))

const CoercedNullableNumberSchema = z
  .union([z.number(), z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null
    }
    if (typeof value === 'string' && value.trim() === '') {
      return null
    }
    return typeof value === 'number' ? value : Number(value.trim())
  })
  .pipe(z.number().finite('El valor numérico de Alegra no es válido').nullable())

export const AlegraStatusSchema = z.enum(['active', 'inactive'])
export type AlegraStatus = z.infer<typeof AlegraStatusSchema>

export const AlegraCompanySchema = z.object({
  id: AlegraIdSchema.nullable().optional(),
  name: z.string().min(1),
  identification: z.string().nullable().optional(),
})
export type AlegraCompany = z.infer<typeof AlegraCompanySchema>

export const AlegraWarehouseSchema = z.object({
  id: AlegraIdSchema,
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  status: AlegraStatusSchema.default('active'),
  isDefault: z.boolean().optional(),
})
export type AlegraWarehouse = z.infer<typeof AlegraWarehouseSchema>

export const AlegraPriceListSchema = z.object({
  id: AlegraIdSchema,
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  status: AlegraStatusSchema.default('active'),
  type: z.enum(['amount', 'percentage']).default('amount'),
  percentage: CoercedNullableNumberSchema.optional(),
})
export type AlegraPriceList = z.infer<typeof AlegraPriceListSchema>

export const AlegraTaxSchema = z.object({
  id: AlegraIdSchema,
  name: z.string().min(1),
  percentage: CoercedNumberSchema,
  type: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  status: AlegraStatusSchema.default('active'),
  deductible: z.boolean().optional(),
})
export type AlegraTax = z.infer<typeof AlegraTaxSchema>

export const AlegraItemPriceSchema = z.object({
  idPriceList: AlegraIdSchema,
  name: z.string().optional(),
  price: CoercedNumberSchema,
})
export type AlegraItemPrice = z.infer<typeof AlegraItemPriceSchema>

export const AlegraItemTaxSchema = z.object({
  id: AlegraIdSchema,
  name: z.string().optional(),
  percentage: CoercedNumberSchema.optional(),
})
export type AlegraItemTax = z.infer<typeof AlegraItemTaxSchema>

export const AlegraItemWarehouseSchema = z.object({
  id: AlegraIdSchema,
  name: z.string().optional(),
  availableQuantity: CoercedNumberSchema.optional(),
  initialQuantity: CoercedNumberSchema.optional(),
})
export type AlegraItemWarehouse = z.infer<typeof AlegraItemWarehouseSchema>

export const AlegraItemInventorySchema = z.object({
  unit: z.string().optional(),
  unitCost: CoercedNumberSchema.optional(),
  availableQuantity: CoercedNumberSchema.optional(),
  warehouses: z.array(AlegraItemWarehouseSchema).default([]),
})
export type AlegraItemInventory = z.infer<typeof AlegraItemInventorySchema>

export const AlegraItemSchema = z.object({
  id: AlegraIdSchema,
  name: z.string().min(1),
  reference: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  status: AlegraStatusSchema.default('active'),
  price: z.array(AlegraItemPriceSchema).default([]),
  tax: z.array(AlegraItemTaxSchema).default([]),
  inventory: AlegraItemInventorySchema.nullable().optional(),
})
export type AlegraItem = z.infer<typeof AlegraItemSchema>

export const AlegraCreateItemInputSchema = z.object({
  name: z.string().min(1).max(150),
  reference: z.string().min(1).max(45),
  description: z.string().max(500).optional(),
  type: z.enum(['product', 'service', 'kit', 'variantParent']).default('product'),
  price: z.array(
    z.object({
      idPriceList: AlegraIdSchema,
      price: z.number().nonnegative(),
    }),
  ),
  tax: z
    .array(
      z.object({
        id: AlegraIdSchema,
      }),
    )
    .optional(),
  inventory: z.object({
    unit: z.string().default('unit'),
    unitCost: z.number().nonnegative().optional(),
    warehouse: z.array(
      z.object({
        id: AlegraIdSchema,
        initialQuantity: z.number().nonnegative(),
      }),
    ),
  }),
})
export type AlegraCreateItemInput = z.infer<typeof AlegraCreateItemInputSchema>

export const AlegraUpdateItemInputSchema = z.object({
  name: z.string().min(1).max(150).optional(),
  description: z.string().max(500).optional(),
  status: AlegraStatusSchema.optional(),
  price: z
    .array(
      z.object({
        idPriceList: AlegraIdSchema,
        price: z.number().nonnegative(),
      }),
    )
    .optional(),
  tax: z
    .array(
      z.object({
        id: AlegraIdSchema,
      }),
    )
    .optional(),
})
export type AlegraUpdateItemInput = z.infer<typeof AlegraUpdateItemInputSchema>

export const AlegraInventoryAdjustmentLineSchema = z.object({
  id: AlegraIdSchema,
  quantity: z.number().positive(),
  type: z.enum(['in', 'out']),
  unitCost: z.number().nonnegative(),
})
export type AlegraInventoryAdjustmentLine = z.infer<typeof AlegraInventoryAdjustmentLineSchema>

export const AlegraInventoryAdjustmentInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe usar formato YYYY-MM-DD'),
  warehouse: z.object({ id: AlegraIdSchema }).optional(),
  observations: z.string().max(500).optional(),
  items: z.array(AlegraInventoryAdjustmentLineSchema).min(1),
})
export type AlegraInventoryAdjustmentInput = z.infer<typeof AlegraInventoryAdjustmentInputSchema>

export const AlegraInventoryAdjustmentSchema = z.object({
  id: AlegraIdSchema,
  date: z.string(),
  observations: z.string().nullable().optional(),
})
export type AlegraInventoryAdjustment = z.infer<typeof AlegraInventoryAdjustmentSchema>
