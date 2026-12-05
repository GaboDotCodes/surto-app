<script setup lang="ts">
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import BaseSelect from '@/components/atoms/BaseSelect.vue'
import { useSettingsContext } from '../context/settingsContext'

const {
  isAlegraConnected,
  catalogsLoading,
  catalogsError,
  defaultsLoading,
  warehouseOptions,
  priceListOptions,
  taxZeroOptions,
  taxFiveOptions,
  taxNineteenOptions,
  form,
  thresholdError,
  isSaving,
  saveSuccessMessage,
  saveErrorMessage,
  lastUpdatedAt,
  saveSettings,
} = useSettingsContext()
</script>

<template>
  <BaseCard
    title="Defaults operativos y mapeo fiscal DIAN"
    subtitle="Selecciona bodega, lista de precios e impuestos reales de tu cuenta de Alegra. Se guardan localmente en SQLite con respaldo inicial desde el entorno."
  >
    <template #header>
      <BaseBadge v-if="catalogsLoading || defaultsLoading" tone="neutral">
        Cargando catálogos…
      </BaseBadge>
      <BaseBadge v-else-if="isAlegraConnected" tone="info">Catálogos de Alegra activos</BaseBadge>
      <BaseBadge v-else tone="warning">Sin catálogos en vivo</BaseBadge>
    </template>

    <div
      v-if="!isAlegraConnected"
      class="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      Conecta tu cuenta de Alegra en el archivo <code class="font-mono text-xs">.env</code> del
      backend para desplegar las bodegas, listas de precios e impuestos reales de tu cuenta.
    </div>

    <div
      v-if="catalogsError"
      class="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
    >
      {{ catalogsError }}
    </div>

    <form
      data-testid="operational-defaults-form"
      class="space-y-6"
      @submit.prevent="saveSettings"
    >
      <div class="grid gap-4 md:grid-cols-2">
        <BaseSelect
          id="default-warehouse"
          v-model="form.defaultWarehouseId"
          test-id="default-warehouse-select"
          label="Bodega por defecto"
          placeholder="Seleccionar bodega…"
          hint="Bodega usada al crear Borradores de Producto y emitir Lotes de Sincronización."
          :options="warehouseOptions"
          :disabled="defaultsLoading"
        />

        <BaseSelect
          id="default-price-list"
          v-model="form.defaultPriceListId"
          test-id="default-price-list-select"
          label="Lista de precios por defecto"
          placeholder="Seleccionar lista de precios…"
          hint="Lista donde se comparan y actualizan los precios de venta en COP."
          :options="priceListOptions"
          :disabled="defaultsLoading"
        />
      </div>

      <div class="border-t border-slate-100 pt-5">
        <h3 class="text-sm font-semibold text-slate-900">
          Mapeo de impuestos reales de Alegra (IVA Colombia)
        </h3>
        <p class="mt-1 text-xs text-slate-500">
          Asocia los registros fiscales reales de tu cuenta para que el cruce con Facturas de
          Proveedor y las sugerencias de IVA apunten al impuesto correcto.
        </p>

        <div class="mt-4 grid gap-4 md:grid-cols-3">
          <BaseSelect
            id="tax-zero"
            v-model="form.taxZeroId"
            test-id="tax-zero-select"
            label="Tarifa 0% (Excluido / Exento)"
            placeholder="Sin asignar"
            :options="taxZeroOptions"
            :disabled="defaultsLoading"
          />

          <BaseSelect
            id="tax-five"
            v-model="form.taxFiveId"
            test-id="tax-five-select"
            label="Tarifa 5% (IVA reducido)"
            placeholder="Sin asignar"
            :options="taxFiveOptions"
            :disabled="defaultsLoading"
          />

          <BaseSelect
            id="tax-nineteen"
            v-model="form.taxNineteenId"
            test-id="tax-nineteen-select"
            label="Tarifa 19% (IVA general)"
            placeholder="Sin asignar"
            :options="taxNineteenOptions"
            :disabled="defaultsLoading"
          />
        </div>
      </div>

      <div class="border-t border-slate-100 pt-5">
        <div class="max-w-md">
          <label
            for="metadata-threshold"
            class="block text-sm font-medium text-slate-700"
          >
            Umbral de similitud de metadata web (0 a 1)
          </label>
          <input
            id="metadata-threshold"
            v-model="form.metadataSimilarityThreshold"
            data-testid="metadata-threshold-input"
            type="number"
            min="0"
            max="1"
            step="0.05"
            :disabled="defaultsLoading"
            class="mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 transition-colors focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
            :class="thresholdError ? 'border-rose-400' : 'border-slate-300'"
          />
          <p v-if="thresholdError" class="mt-1 text-xs text-rose-600">
            {{ thresholdError }}
          </p>
          <p v-else class="mt-1 text-xs text-slate-500">
            Valor recomendado: 0.45. Cuando el nombre de un Producto de Alegra difiera por debajo de
            este umbral frente a la Sugerencia Web, se mostrará alerta de divergencia.
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4">
        <div class="text-xs text-slate-500">
          <p v-if="saveSuccessMessage" class="font-medium text-emerald-700">
            {{ saveSuccessMessage }}
          </p>
          <p v-else-if="saveErrorMessage" class="font-medium text-rose-600">
            {{ saveErrorMessage }}
          </p>
          <p v-else-if="lastUpdatedAt">
            Última actualización guardada en SQLite: {{ lastUpdatedAt }}
          </p>
          <p v-else>Usando valores iniciales definidos en variables de entorno.</p>
        </div>

        <BaseButton
          type="submit"
          variant="primary"
          :loading="isSaving"
          :disabled="defaultsLoading || Boolean(thresholdError)"
          data-testid="save-settings-button"
        >
          Guardar configuración operativa
        </BaseButton>
      </div>
    </form>
  </BaseCard>
</template>
