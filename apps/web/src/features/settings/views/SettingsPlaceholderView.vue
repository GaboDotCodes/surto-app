<script setup lang="ts">
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import StatusIndicator from '@/components/molecules/StatusIndicator.vue'
import { useAppShellContext } from '@/features/shell/context/appShellContext'

const { health } = useAppShellContext()
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6">
    <BaseCard
      title="Estado de la plataforma local"
      subtitle="Conectividad entre el navegador, el backend Hono y la base de datos SQLite local."
    >
      <template #header>
        <BaseBadge :tone="health.tone">{{ health.label }}</BaseBadge>
      </template>

      <StatusIndicator :tone="health.tone" :label="health.label" :detail="health.detail" />
    </BaseCard>

    <BaseCard
      title="Configuración de Alegra y Proveedores"
      subtitle="Las credenciales de Alegra, búsqueda web e IA residen exclusivamente en el archivo .env del backend."
    >
      <p class="text-sm text-slate-600">
        Aquí podrás consultar el estado de conexión con tu cuenta de Alegra y seleccionar
        bodega por defecto, lista de precios y mapeo de impuestos DIAN (0%, 5% y 19%) desde
        catálogos reales.
      </p>
    </BaseCard>
  </div>
</template>
