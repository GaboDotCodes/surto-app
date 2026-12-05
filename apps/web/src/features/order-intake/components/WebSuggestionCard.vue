<script setup lang="ts">
import { computed } from 'vue'
import type { IntakeLine } from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import { formatCop, resolveAlegraDisplayPrice } from '@/utils/formatters'

export interface WebSuggestionCardProps {
  line: IntakeLine
  defaultPriceListId?: string | null
  readonly?: boolean
  enriching?: boolean
}

const props = withDefaults(defineProps<WebSuggestionCardProps>(), {
  defaultPriceListId: null,
  readonly: false,
  enriching: false,
})

const emit = defineEmits<{
  enrich: []
  'apply-price': []
  'apply-metadata': []
}>()

const suggestion = computed(() => props.line.webSuggestion)
const alegraPrice = computed(() =>
  resolveAlegraDisplayPrice(props.line.alegraSnapshot, props.defaultPriceListId),
)

const priceDiffPercent = computed<number | null>(() => {
  const market = suggestion.value?.averagePriceCop
  const current = alegraPrice.value
  if (market == null || current == null || current <= 0) return null
  return Math.round(((market - current) / current) * 100)
})

const formattedPriceDiff = computed<string | null>(() => {
  const diff = priceDiffPercent.value
  if (diff == null) return null
  return diff > 0 ? `+${diff}%` : `${diff}%`
})

const sourceCountLabel = computed(() => {
  const count = suggestion.value?.sourceCount ?? 0
  return count === 1 ? '1 fuente' : `${count} fuentes`
})
</script>

<template>
  <div
    :data-testid="`web-suggestion-card-${line.id}`"
    class="space-y-3 rounded-lg border border-sky-200 bg-sky-50/40 p-3 text-xs text-slate-700"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="font-semibold text-sky-950">Sugerencia Web (Colombia)</span>
        <BaseBadge v-if="line.webEnrichStatus === 'pending' || enriching" tone="warning">
          Consultando Sugerencia Web...
        </BaseBadge>
        <BaseBadge v-else-if="line.webEnrichStatus === 'ready' && suggestion?.provider === 'cache'" tone="info">
          Caché local 7 días
        </BaseBadge>
        <BaseBadge v-else-if="line.webEnrichStatus === 'ready'" tone="success">
          Verificada
        </BaseBadge>
        <BaseBadge v-else-if="line.webEnrichStatus === 'no_match'" tone="neutral">
          Sin coincidencia
        </BaseBadge>
        <BaseBadge v-else-if="line.webEnrichStatus === 'error'" tone="danger">
          Error web
        </BaseBadge>
      </div>

      <BaseButton
        v-if="
          (line.origin === 'alegra_existing' && line.webEnrichStatus === 'idle') ||
          line.webEnrichStatus === 'error' ||
          line.webEnrichStatus === 'no_match'
        "
        :data-testid="`verify-web-btn-${line.id}`"
        variant="secondary"
        size="sm"
        :loading="enriching"
        :disabled="readonly"
        @click="emit('enrich')"
      >
        {{
          line.webEnrichStatus === 'idle'
            ? 'Verificar en internet'
            : line.webEnrichStatus === 'error'
              ? 'Reintentar verificación'
              : 'Buscar nuevamente'
        }}
      </BaseButton>
    </div>

    <p v-if="line.webEnrichStatus === 'pending' || enriching" class="text-sky-900">
      Consultando Sugerencia Web en droguerías y papelerías de Colombia…
    </p>

    <p
      v-else-if="line.origin === 'alegra_existing' && line.webEnrichStatus === 'idle'"
      class="text-slate-600"
    >
      La verificación automática para <strong>Productos de Alegra</strong> está desactivada. Usa
      <strong>Verificar en internet</strong> si deseas comparar precio de mercado en COP.
    </p>

    <p v-else-if="line.webEnrichStatus === 'idle'" class="text-slate-600">
      Aún sin consulta web. Se ejecutará automáticamente al clasificar el
      <strong>Borrador de Producto</strong> en Alegra.
    </p>

    <p v-else-if="line.webEnrichStatus === 'no_match'" class="text-slate-600">
      Sin coincidencia en internet — completa los datos del producto manualmente sin bloquear la
      sesión.
    </p>

    <p v-else-if="line.webEnrichStatus === 'error'" class="text-rose-700">
      No fue posible obtener la Sugerencia Web en este momento. Puedes continuar manualmente o
      reintentar.
    </p>

    <template v-else-if="line.webEnrichStatus === 'ready' && suggestion">
      <div class="flex items-start gap-3">
        <div
          v-if="suggestion.imageUrl"
          class="shrink-0 overflow-hidden rounded-md border border-slate-200 bg-white p-1"
        >
          <img
            :data-testid="`web-suggestion-image-${line.id}`"
            :src="suggestion.imageUrl"
            :alt="suggestion.title"
            class="h-16 w-16 object-contain"
            loading="lazy"
          />
          <p class="mt-0.5 text-center text-[10px] text-slate-400">Solo Surto</p>
        </div>

        <div class="min-w-0 flex-1 space-y-1">
          <p class="text-sm font-semibold text-slate-900">{{ suggestion.title }}</p>
          <p v-if="suggestion.presentation" class="text-xs font-medium text-sky-900">
            Presentación sugerida: {{ suggestion.presentation }}
          </p>
          <p v-if="suggestion.description" class="line-clamp-2 text-xs text-slate-600">
            {{ suggestion.description }}
          </p>
        </div>
      </div>

      <div
        v-if="line.detectedPackHint?.isPack"
        :data-testid="`pack-hint-badge-${line.id}`"
        class="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950"
      >
        <strong>Posible Empaque Contenedor:</strong>
        {{ line.detectedPackHint.matchedPhrase || 'Empaque mayorista detectado' }}
        <template v-if="line.detectedPackHint.suggestedUnitsPerPack">
          ({{ line.detectedPackHint.suggestedUnitsPerPack }} unidades estimadas)
        </template>
      </div>

      <!-- Market COP price summary -->
      <div
        v-if="suggestion.averagePriceCop != null"
        class="rounded-md border border-slate-200 bg-white p-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Precio de mercado Colombia ({{ sourceCountLabel }})
            </p>
            <div class="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span class="text-sm font-bold text-slate-900">
                Promedio: {{ formatCop(suggestion.averagePriceCop) }}
              </span>
              <span v-if="suggestion.minPriceCop != null" class="text-slate-500">
                Mín: {{ formatCop(suggestion.minPriceCop) }}
              </span>
              <span v-if="suggestion.maxPriceCop != null" class="text-slate-500">
                Máx: {{ formatCop(suggestion.maxPriceCop) }}
              </span>
            </div>
          </div>

          <BaseButton
            :data-testid="`apply-suggested-price-${line.id}`"
            variant="primary"
            size="sm"
            :disabled="readonly"
            @click="emit('apply-price')"
          >
            Aplicar precio sugerido
          </BaseButton>
        </div>

        <!-- Always visible on verified Alegra existing products -->
        <div
          v-if="line.origin === 'alegra_existing'"
          :data-testid="`price-comparison-${line.id}`"
          class="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-xs"
        >
          <span class="font-medium text-slate-600">
            Alegra: <strong class="text-slate-900">{{ formatCop(alegraPrice) }}</strong>
          </span>
          <span class="text-slate-400">vs</span>
          <span class="font-medium text-slate-600">
            Mercado:
            <strong class="text-slate-900">{{ formatCop(suggestion.averagePriceCop) }}</strong>
          </span>
          <BaseBadge
            v-if="formattedPriceDiff"
            :tone="
              priceDiffPercent != null && Math.abs(priceDiffPercent) >= 15
                ? 'warning'
                : 'neutral'
            "
          >
            {{ formattedPriceDiff }}
          </BaseBadge>
        </div>
      </div>

      <!-- Metadata divergence warning: ONLY shown when hasMetadataWarning === true -->
      <div
        v-if="line.origin === 'alegra_existing' && line.hasMetadataWarning"
        :data-testid="`metadata-warning-${line.id}`"
        class="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-semibold">Alerta de divergencia de metadata</p>
          <BaseBadge tone="warning">Revisar ficha</BaseBadge>
        </div>
        <p>
          El nombre vigente en Alegra
          (<strong>{{ line.alegraSnapshot?.name || 'Sin nombre' }}</strong>) es genérico o difiere
          de la <strong>Sugerencia Web</strong> (<strong>{{ suggestion.title }}</strong>).
        </p>
        <div class="flex justify-end">
          <BaseButton
            :data-testid="`apply-web-metadata-${line.id}`"
            variant="secondary"
            size="sm"
            :disabled="readonly"
            @click="emit('apply-metadata')"
          >
            Aplicar título y descripción web
          </BaseButton>
        </div>
      </div>
    </template>
  </div>
</template>
