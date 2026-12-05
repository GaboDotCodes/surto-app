<script setup lang="ts">
import type { IntakeLine } from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'

export interface IntakeLineLookupBadgesProps {
  line: IntakeLine
  readonly?: boolean
  retrying?: boolean
}

withDefaults(defineProps<IntakeLineLookupBadgesProps>(), {
  readonly: false,
  retrying: false,
})

const emit = defineEmits<{
  retry: []
}>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5">
    <BaseBadge v-if="line.alegraLookupStatus === 'pending'" tone="warning">
      Consultando Alegra...
    </BaseBadge>

    <template v-else-if="line.alegraLookupStatus === 'error'">
      <BaseBadge tone="danger" :title="line.alegraLookupError ?? undefined">
        Error de conexión
      </BaseBadge>
      <BaseButton
        :data-testid="`retry-lookup-${line.id}`"
        variant="secondary"
        size="sm"
        :loading="retrying"
        :disabled="readonly"
        @click.stop="emit('retry')"
      >
        Reintentar
      </BaseButton>
    </template>

    <template v-else-if="line.origin === 'alegra_existing'">
      <BaseBadge tone="success">Producto de Alegra</BaseBadge>
      <BaseBadge v-if="line.alegraSnapshot?.status === 'inactive'" tone="danger">
        Inactivo en Alegra
      </BaseBadge>
    </template>

    <BaseBadge v-else tone="info">Borrador de Producto</BaseBadge>

    <BaseBadge v-if="line.webEnrichStatus === 'pending'" tone="warning">
      Consultando web...
    </BaseBadge>
    <BaseBadge v-else-if="line.webEnrichStatus === 'ready'" tone="info">
      Sugerencia Web
    </BaseBadge>
    <BaseBadge v-else-if="line.webEnrichStatus === 'no_match'" tone="neutral">
      Sin coincidencia web
    </BaseBadge>

    <BaseBadge v-if="line.hasMetadataWarning" tone="warning">
      Divergencia de metadata
    </BaseBadge>
    <BaseBadge
      v-if="line.taxSource === 'ai_suggested' && !line.aiTaxSuggestion?.confirmed"
      :data-testid="`ai-tax-badge-${line.id}`"
      tone="warning"
    >
      <template v-if="line.aiTaxSuggestion">
        IVA {{ line.aiTaxSuggestion.taxPercent }}% · Sugerido por IA — confirmar
      </template>
      <template v-else>
        Sugerido por IA — confirmar
      </template>
    </BaseBadge>
    <BaseBadge
      v-if="line.packagingRule"
      :data-testid="`pack-rule-badge-${line.id}`"
      tone="info"
    >
      <template v-if="line.packScanCount > 0">
        Empaque: {{ line.packScanCount }} × {{ line.packagingRule.unitsPerPack }}
      </template>
      <template v-else>
        Regla ×{{ line.packagingRule.unitsPerPack }}
      </template>
    </BaseBadge>
    <BaseBadge
      v-else-if="line.detectedPackHint?.isPack"
      :data-testid="`pack-detected-badge-${line.id}`"
      tone="warning"
    >
      Empaque detectado
    </BaseBadge>
  </div>
</template>
