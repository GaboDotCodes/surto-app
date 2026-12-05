import { z } from 'zod'

export const AddonIdSchema = z.enum(['order-intake', 'settings'])
export type AddonId = z.infer<typeof AddonIdSchema>

export const AddonStatusSchema = z.enum(['active', 'coming_soon'])
export type AddonStatus = z.infer<typeof AddonStatusSchema>

export const AddonKindSchema = z.enum(['addon', 'system'])
export type AddonKind = z.infer<typeof AddonKindSchema>

export const AddonIconSchema = z.enum(['barcode', 'settings'])
export type AddonIcon = z.infer<typeof AddonIconSchema>

export const AddonMetadataSchema = z.object({
  id: AddonIdSchema,
  name: z.string().min(1),
  shortName: z.string().min(1),
  description: z.string().min(1),
  route: z.string().startsWith('/'),
  icon: AddonIconSchema,
  kind: AddonKindSchema,
  status: AddonStatusSchema,
})

export type AddonMetadata = z.infer<typeof AddonMetadataSchema>

export const ADDON_REGISTRY: readonly AddonMetadata[] = Object.freeze([
  AddonMetadataSchema.parse({
    id: 'order-intake',
    name: 'Carga Rápida de Pedidos',
    shortName: 'Carga Rápida',
    description:
      'Escaneo continuo por Sesión de Ingreso, Sugerencias Web en COP, Reglas de Empaque y Lotes de Sincronización hacia Alegra.',
    route: '/addons/order-intake',
    icon: 'barcode',
    kind: 'addon',
    status: 'active',
  }),
  AddonMetadataSchema.parse({
    id: 'settings',
    name: 'Configuración de Alegra',
    shortName: 'Configuración',
    description:
      'Estado de integraciones, catálogos reales de bodegas, listas de precios e impuestos DIAN.',
    route: '/settings',
    icon: 'settings',
    kind: 'system',
    status: 'active',
  }),
])
