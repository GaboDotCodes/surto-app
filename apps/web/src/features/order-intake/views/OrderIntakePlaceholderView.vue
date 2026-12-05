<script setup lang="ts">
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6">
    <BaseCard
      title="Carga Rápida de Pedidos"
      subtitle="Addon #1 de Surto para recepción de mercancía e inventario en Alegra (COP)."
    >
      <template #header>
        <BaseBadge tone="info">Módulo registrado</BaseBadge>
      </template>

      <div class="space-y-4 text-sm text-slate-600">
        <p>
          Desde aquí operarás cada <strong>Sesión de Ingreso</strong> en
          <strong>Modo Asistido</strong> o <strong>Modo Auto</strong>, consolidando
          <strong>Líneas de Ingreso</strong>, <strong>Reglas de Empaque</strong> y
          <strong>Sugerencias Web</strong> antes de emitir el
          <strong>Lote de Sincronización</strong> desde <strong>Revisión Final</strong>.
        </p>

        <div class="grid gap-3 sm:grid-cols-3">
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Escaneo continuo
            </p>
            <p class="mt-1 text-sm font-medium text-slate-900">
              Persistencia inmediata en SQLite local sin bloqueos de red.
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Empaques y Factura
            </p>
            <p class="mt-1 text-sm font-medium text-slate-900">
              Conversión de Empaque Contenedor y cruce con Factura de Proveedor.
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Revisión Final
            </p>
            <p class="mt-1 text-sm font-medium text-slate-900">
              Validación de Borradores de Producto y Productos de Alegra antes de sincronizar.
            </p>
          </div>
        </div>
      </div>
    </BaseCard>
  </div>
</template>
