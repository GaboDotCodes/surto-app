<script setup lang="ts">
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import StatusIndicator from '@/components/molecules/StatusIndicator.vue'
import { useSettingsContext } from '../context/settingsContext'

const {
  alegraSummary,
  searchSummary,
  llmSummary,
  llmModels,
  isCheckingStatus,
  refreshConnections,
} = useSettingsContext()
</script>

<template>
  <BaseCard
    title="Estado de integraciones"
    subtitle="Las credenciales de Alegra, búsqueda web e IA viven exclusivamente en el archivo .env del backend y nunca se envían al navegador."
  >
    <template #header>
      <BaseButton
        variant="secondary"
        size="sm"
        :loading="isCheckingStatus"
        data-testid="refresh-connections-button"
        @click="refreshConnections"
      >
        Verificar conexiones
      </BaseButton>
    </template>

    <div class="grid gap-4 md:grid-cols-3">
      <div
        v-for="card in [alegraSummary, searchSummary, llmSummary]"
        :key="card.title"
        class="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4"
      >
        <div class="flex items-start justify-between gap-2">
          <h3 class="text-sm font-semibold text-slate-900">{{ card.title }}</h3>
          <BaseBadge :tone="card.tone">{{ card.badge }}</BaseBadge>
        </div>

        <StatusIndicator :tone="card.tone" :label="card.headline" :detail="card.detail" />

        <dl
          v-if="card.title === llmSummary.title && llmModels"
          data-testid="llm-model-routing"
          class="mt-1 space-y-1 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-700"
        >
          <div class="flex items-center justify-between gap-2">
            <dt class="font-medium text-slate-500">Rápido:</dt>
            <dd class="font-mono font-semibold text-slate-900">{{ llmModels.fast }}</dd>
          </div>
          <div class="flex items-center justify-between gap-2">
            <dt class="font-medium text-slate-500">Razonamiento:</dt>
            <dd class="font-mono font-semibold text-slate-900">{{ llmModels.reasoning }}</dd>
          </div>
          <div class="flex items-center justify-between gap-2">
            <dt class="font-medium text-slate-500">Visión:</dt>
            <dd class="font-mono font-semibold text-slate-900">{{ llmModels.vision }}</dd>
          </div>
        </dl>
      </div>
    </div>
  </BaseCard>
</template>
