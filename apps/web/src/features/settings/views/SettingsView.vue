<script setup lang="ts">
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import StatusIndicator from '@/components/molecules/StatusIndicator.vue'
import { useAppShellContext } from '@/features/shell/context/appShellContext'
import IntegrationStatusGrid from '../components/IntegrationStatusGrid.vue'
import OperationalDefaultsForm from '../components/OperationalDefaultsForm.vue'
import { useSettingsConfig } from '../composables/useSettingsConfig'
import { provideSettingsContext } from '../context/settingsContext'

const { health } = useAppShellContext()
const settingsContext = useSettingsConfig()
provideSettingsContext(settingsContext)
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6">
    <BaseCard
      title="Estado de la plataforma local"
      subtitle="Conectividad entre el navegador, el backend Hono y la base de datos SQLite local."
    >
      <template #header>
        <BaseBadge :tone="health.tone">{{ health.label }}</BaseBadge>
      </template>

      <StatusIndicator :tone="health.tone" :label="health.label" :detail="health.detail" />
    </BaseCard>

    <IntegrationStatusGrid />

    <OperationalDefaultsForm />
  </div>
</template>
