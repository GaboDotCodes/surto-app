<script setup lang="ts">
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import StatusIndicator from '@/components/molecules/StatusIndicator.vue'
import { useSettingsContext } from '../context/settingsContext'

const { alegraSummary, searchSummary, llmSummary, isCheckingStatus, refreshConnections } =
  useSettingsContext()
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
      </div>
    </div>
  </BaseCard>
</template>
