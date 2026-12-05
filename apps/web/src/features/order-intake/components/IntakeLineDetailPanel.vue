<script setup lang="ts">
import { ref, watch } from 'vue'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import BaseInput from '@/components/atoms/BaseInput.vue'
import { useOrderIntakeContext } from '../context/orderIntakeContext'

const { selectedLine, isSessionReadonly, updateLineDraft } = useOrderIntakeContext()

const draftName = ref('')
const draftPresentation = ref('')
const draftDescription = ref('')
const draftSalePrice = ref('')
const draftUnitCost = ref('')
const savedNotice = ref(false)

watch(
  selectedLine,
  (line) => {
    savedNotice.value = false
    draftName.value = line?.draftName ?? ''
    draftPresentation.value = line?.draftPresentation ?? ''
    draftDescription.value = line?.draftDescription ?? ''
    draftSalePrice.value = line?.draftSalePrice != null ? String(line.draftSalePrice) : ''
    draftUnitCost.value = line?.draftUnitCost != null ? String(line.draftUnitCost) : ''
  },
  { immediate: true },
)

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  return Number.isFinite(num) && num >= 0 ? num : null
}

async function onSaveDraft() {
  if (!selectedLine.value || isSessionReadonly.value) return
  await updateLineDraft(selectedLine.value.id, {
    draftName: draftName.value.trim() || null,
    draftPresentation: draftPresentation.value.trim() || null,
    draftDescription: draftDescription.value.trim() || null,
    draftSalePrice: parseOptionalNumber(draftSalePrice.value),
    draftUnitCost: parseOptionalNumber(draftUnitCost.value),
  })
  savedNotice.value = true
}
</script>

<template>
  <BaseCard
    data-testid="assisted-detail-panel"
    title="Detalle de Línea de Ingreso"
    subtitle="Edita los campos del Borrador de Producto mientras sigues escaneando."
  >
    <div v-if="!selectedLine" class="text-sm text-slate-500">
      Escanea o selecciona una <strong>Línea de Ingreso</strong> para ver y editar su detalle.
    </div>

    <form v-else class="space-y-4" @submit.prevent="onSaveDraft">
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
        <div>
          <p class="text-xs font-medium text-slate-500">Código de barras</p>
          <p class="font-mono text-sm font-semibold text-slate-900">{{ selectedLine.barcode }}</p>
        </div>
        <div class="flex items-center gap-2">
          <BaseBadge :tone="selectedLine.origin === 'alegra_existing' ? 'success' : 'info'">
            {{
              selectedLine.origin === 'alegra_existing'
                ? 'Producto de Alegra'
                : 'Borrador de Producto'
            }}
          </BaseBadge>
          <BaseBadge tone="neutral">{{ selectedLine.scannedQuantity }} uds.</BaseBadge>
        </div>
      </div>

      <BaseInput
        id="draft-name"
        v-model="draftName"
        label="Nombre del producto"
        placeholder="Ej. Acetaminofén 500mg"
        :disabled="isSessionReadonly"
      />

      <BaseInput
        id="draft-presentation"
        v-model="draftPresentation"
        label="Presentación"
        placeholder="Ej. Caja x 10 tabletas"
        :disabled="isSessionReadonly"
      />

      <div class="flex flex-col gap-1.5">
        <label for="draft-description" class="text-sm font-medium text-slate-700">
          Descripción
        </label>
        <textarea
          id="draft-description"
          v-model="draftDescription"
          rows="2"
          :disabled="isSessionReadonly"
          placeholder="Detalle visible en Alegra"
          class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
        />
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <BaseInput
          id="draft-sale-price"
          v-model="draftSalePrice"
          type="number"
          label="Precio de venta (COP)"
          placeholder="Ej. 6500"
          :disabled="isSessionReadonly"
        />
        <BaseInput
          id="draft-unit-cost"
          v-model="draftUnitCost"
          type="number"
          label="Costo unitario (COP)"
          placeholder="Ej. 4200"
          :disabled="isSessionReadonly"
        />
      </div>

      <div class="flex items-center justify-between gap-2 pt-1">
        <span v-if="savedNotice" class="text-xs font-medium text-emerald-700">
          Cambios guardados en la Línea de Ingreso
        </span>
        <span v-else class="text-xs text-slate-400">
          {{
            isSessionReadonly
              ? 'Sesión finalizada en modo solo lectura'
              : 'Los cambios se guardan localmente en SQLite'
          }}
        </span>
        <BaseButton
          data-testid="save-draft-btn"
          type="submit"
          variant="primary"
          size="sm"
          :disabled="isSessionReadonly"
        >
          Guardar detalle
        </BaseButton>
      </div>
    </form>
  </BaseCard>
</template>
