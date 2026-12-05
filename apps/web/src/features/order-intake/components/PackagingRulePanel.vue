<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { IntakeLine } from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import { useOrderIntakeContext } from '../context/orderIntakeContext'

export interface PackagingRulePanelProps {
  line: IntakeLine
}

const props = defineProps<PackagingRulePanelProps>()

const {
  isSessionReadonly,
  pendingPackLinkLineId,
  capturedSealBarcode,
  linkingPackLineId,
  startPackSealCapture,
  cancelPackSealCapture,
  clearCapturedSealBarcode,
  linkPackagingRule,
  dismissPackHint,
  applyProratedUnitPrice,
} = useOrderIntakeContext()

const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})

function formatCop(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Sin definir'
  return copFormatter.format(value)
}

const isFormOpen = ref(false)
const useSameBarcode = ref(false)
const targetBarcodeInput = ref('')
const unitsPerPackInput = ref('10')
const labelInput = ref('')
const localValidationError = ref<string | null>(null)

const isCapturingSeal = computed(() => pendingPackLinkLineId.value === props.line.id)
const isSavingRule = computed(() => linkingPackLineId.value === props.line.id)

const rule = computed(() => props.line.packagingRule)
const hasUnlinkedPackHint = computed(
  () => Boolean(props.line.detectedPackHint?.isPack) && !props.line.packagingRule,
)

const isSameBarcodeRule = computed(
  () => Boolean(rule.value && rule.value.packBarcode === rule.value.targetBarcode),
)

const boxMarketPrice = computed(() => props.line.webSuggestion?.averagePriceCop ?? null)

const proratedUnitPrice = computed<number | null>(() => {
  if (!isSameBarcodeRule.value || !rule.value || boxMarketPrice.value == null) return null
  return Math.round(boxMarketPrice.value / rule.value.unitsPerPack)
})

const effectivePackCount = computed(() =>
  props.line.packScanCount > 0 ? props.line.packScanCount : Math.max(1, props.line.scannedQuantity),
)

const parsedUnitsPerPack = computed(() => {
  const num = Number.parseInt(unitsPerPackInput.value, 10)
  return Number.isInteger(num) && num >= 2 ? num : null
})

// Reset form when switching to a different line
watch(
  () => props.line.id,
  () => {
    isFormOpen.value = false
    localValidationError.value = null
  },
)

// Populate targetBarcodeInput when hardware scanner captures EAN_SELLO for this line
watch(
  () => capturedSealBarcode.value,
  (captured) => {
    if (!captured || !isCapturingSeal.value) return
    useSameBarcode.value = false
    targetBarcodeInput.value = captured
    localValidationError.value = null
    clearCapturedSealBarcode()
    cancelPackSealCapture()
  },
)

function openLinkForm(activateCapture: boolean) {
  localValidationError.value = null
  if (rule.value) {
    useSameBarcode.value = rule.value.packBarcode === rule.value.targetBarcode
    targetBarcodeInput.value = useSameBarcode.value ? '' : rule.value.targetBarcode
    unitsPerPackInput.value = String(rule.value.unitsPerPack)
    labelInput.value = rule.value.label ?? ''
  } else {
    useSameBarcode.value = false
    targetBarcodeInput.value = ''
    unitsPerPackInput.value = String(props.line.detectedPackHint?.suggestedUnitsPerPack ?? 10)
    labelInput.value = props.line.detectedPackHint?.matchedPhrase ?? ''
  }

  isFormOpen.value = true
  if (activateCapture && !useSameBarcode.value) {
    startPackSealCapture(props.line.id)
  }
}

function closeForm() {
  isFormOpen.value = false
  localValidationError.value = null
  if (isCapturingSeal.value) {
    cancelPackSealCapture()
  }
}

function toggleSameBarcodeMode(checked: boolean) {
  useSameBarcode.value = checked
  localValidationError.value = null
  if (checked && isCapturingSeal.value) {
    cancelPackSealCapture()
  }
}

function toggleSealCapture() {
  if (isCapturingSeal.value) {
    cancelPackSealCapture()
  } else {
    useSameBarcode.value = false
    startPackSealCapture(props.line.id)
  }
}

async function onSaveRule() {
  if (isSessionReadonly.value || isSavingRule.value) return
  localValidationError.value = null

  const units = parsedUnitsPerPack.value
  if (units == null) {
    localValidationError.value = 'Ingresa un entero mayor o igual a 2 unidades por empaque'
    return
  }

  const trimmedTarget = targetBarcodeInput.value.trim()
  if (!useSameBarcode.value && !trimmedTarget) {
    localValidationError.value =
      'Escanea o digita el código del sello (EAN_SELLO), o marca "Mismo código de la caja"'
    return
  }

  const packBarcode = rule.value?.packBarcode ?? props.line.barcode
  const trimmedLabel = labelInput.value.trim()

  const result = await linkPackagingRule(props.line.id, {
    ...(useSameBarcode.value ? { targetBarcode: packBarcode } : { targetBarcode: trimmedTarget }),
    unitsPerPack: units,
    ...(trimmedLabel ? { label: trimmedLabel } : { label: null }),
  })

  if (result) {
    isFormOpen.value = false
  }
}
</script>

<template>
  <div :data-testid="`packaging-rule-panel-${line.id}`" class="space-y-2.5">
    <!-- State A: Semantic Empaque Contenedor detection banner (non-blocking) -->
    <div
      v-if="hasUnlinkedPackHint && !isFormOpen"
      :data-testid="`pack-hint-banner-${line.id}`"
      class="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="font-semibold">Empaque Contenedor detectado</p>
        <BaseBadge tone="warning">
          {{ line.detectedPackHint?.matchedPhrase || 'Empaque mayorista' }}
          <template v-if="line.detectedPackHint?.suggestedUnitsPerPack">
            · {{ line.detectedPackHint.suggestedUnitsPerPack }} uds.
          </template>
        </BaseBadge>
      </div>
      <p class="text-amber-900">
        Si este producto se vende por sellos, blísters o unidades individuales, vincula el código
        del sello para crear una <strong>Regla de Empaque</strong> automática.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <BaseButton
          :data-testid="`start-link-pack-btn-${line.id}`"
          type="button"
          variant="primary"
          size="sm"
          :disabled="isSessionReadonly"
          @click="openLinkForm(true)"
        >
          Vincular sello
        </BaseButton>
        <BaseButton
          :data-testid="`dismiss-pack-hint-btn-${line.id}`"
          type="button"
          variant="secondary"
          size="sm"
          :disabled="isSessionReadonly"
          @click="dismissPackHint(line.id)"
        >
          Se vende por caja completa
        </BaseButton>
      </div>
    </div>

    <!-- State B: Active Regla de Empaque summary & prorated unit price -->
    <div
      v-if="rule && !isFormOpen"
      :data-testid="`active-packaging-rule-${line.id}`"
      class="space-y-2.5 rounded-lg border border-teal-200 bg-teal-50/60 p-3 text-xs text-teal-950"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-0.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-semibold">
              Empaque Contenedor: {{ effectivePackCount }} × {{ rule.unitsPerPack }} =
              {{ line.scannedQuantity }} uds.
            </span>
            <BaseBadge v-if="rule.label" tone="info">{{ rule.label }}</BaseBadge>
          </div>
          <p class="font-mono text-[11px] text-teal-900">
            <template v-if="rule.packBarcode !== rule.targetBarcode">
              Caja {{ rule.packBarcode }} → Sello {{ rule.targetBarcode }}
            </template>
            <template v-else>
              Mismo código ({{ rule.packBarcode }}) · {{ rule.unitsPerPack }} uds. por empaque
            </template>
          </p>
        </div>

        <BaseButton
          :data-testid="`edit-pack-rule-btn-${line.id}`"
          type="button"
          variant="secondary"
          size="sm"
          :disabled="isSessionReadonly"
          @click="openLinkForm(false)"
        >
          Editar Regla de Empaque
        </BaseButton>
      </div>

      <!-- Prorated unit price when same barcode (packBarcode === targetBarcode) and box web price exists -->
      <div
        v-if="isSameBarcodeRule && boxMarketPrice != null && proratedUnitPrice != null"
        :data-testid="`prorated-price-box-${line.id}`"
        class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-teal-200 bg-white p-2.5 text-xs"
      >
        <div class="space-y-0.5">
          <p class="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Referencia de precio por empaque y prorrateo unitario
          </p>
          <p class="text-slate-700">
            Empaque completo: <strong class="text-slate-900">{{ formatCop(boxMarketPrice) }}</strong>
            · Precio unitario prorrateado (÷ {{ rule.unitsPerPack }}):
            <strong class="text-teal-900">{{ formatCop(proratedUnitPrice) }}</strong>
          </p>
        </div>

        <BaseButton
          :data-testid="`apply-prorated-price-btn-${line.id}`"
          type="button"
          variant="primary"
          size="sm"
          :disabled="isSessionReadonly"
          @click="applyProratedUnitPrice(line.id)"
        >
          Aplicar precio unitario prorrateado
        </BaseButton>
      </div>
    </div>

    <!-- State C: Manual configure button when no rule & no hint -->
    <div v-if="!rule && !hasUnlinkedPackHint && !isFormOpen" class="flex justify-end">
      <BaseButton
        :data-testid="`configure-pack-rule-btn-${line.id}`"
        type="button"
        variant="secondary"
        size="sm"
        :disabled="isSessionReadonly"
        @click="openLinkForm(false)"
      >
        Configurar Regla de Empaque
      </BaseButton>
    </div>

    <!-- Create / Edit Regla de Empaque form -->
    <div
      v-if="isFormOpen"
      :data-testid="`packaging-rule-form-${line.id}`"
      class="space-y-3 rounded-lg border border-teal-300 bg-white p-3 text-xs text-slate-700 shadow-2xs"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="font-semibold text-slate-900">
          {{ rule ? 'Editar Regla de Empaque' : 'Vincular Empaque Contenedor' }}
        </p>
        <BaseBadge v-if="isCapturingSeal" :data-testid="`capturing-seal-indicator-${line.id}`" tone="warning">
          Esperando escaneo del sello...
        </BaseBadge>
      </div>

      <label class="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
        <input
          :data-testid="`same-barcode-checkbox-${line.id}`"
          type="checkbox"
          :checked="useSameBarcode"
          :disabled="isSessionReadonly || isSavingRule"
          class="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
          @change="toggleSameBarcodeMode(($event.target as HTMLInputElement).checked)"
        />
        <span>Mismo código de la caja (el sello no trae código impreso)</span>
      </label>

      <div v-if="!useSameBarcode" class="space-y-1.5">
        <label class="block font-medium text-slate-700">
          Código del sello (EAN_SELLO)
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <input
            :data-testid="`target-barcode-input-${line.id}`"
            v-model="targetBarcodeInput"
            type="text"
            :disabled="isSessionReadonly || isSavingRule"
            placeholder="Escanea el sello con la pistola o digita su código"
            class="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
          />
          <BaseButton
            :data-testid="`toggle-seal-capture-btn-${line.id}`"
            type="button"
            variant="secondary"
            size="sm"
            :disabled="isSessionReadonly || isSavingRule"
            @click="toggleSealCapture"
          >
            {{ isCapturingSeal ? 'Cancelar captura' : 'Capturar con pistola' }}
          </BaseButton>
        </div>
      </div>

      <div class="grid gap-2.5 sm:grid-cols-2">
        <div class="space-y-1">
          <label class="block font-medium text-slate-700">Unidades por empaque</label>
          <input
            :data-testid="`units-per-pack-input-${line.id}`"
            v-model="unitsPerPackInput"
            type="number"
            min="2"
            step="1"
            :disabled="isSessionReadonly || isSavingRule"
            class="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div class="space-y-1">
          <label class="block font-medium text-slate-700">Etiqueta (opcional)</label>
          <input
            :data-testid="`pack-label-input-${line.id}`"
            v-model="labelInput"
            type="text"
            maxlength="120"
            :disabled="isSessionReadonly || isSavingRule"
            placeholder="Ej. Caja x 10 sellos"
            class="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>
      </div>

      <p v-if="parsedUnitsPerPack" class="rounded bg-slate-50 px-2.5 py-1.5 text-slate-600">
        Desglose resultante:
        <strong class="text-slate-900">
          {{ effectivePackCount }} × {{ parsedUnitsPerPack }} =
          {{ effectivePackCount * parsedUnitsPerPack }} uds.
        </strong>
      </p>

      <p v-if="localValidationError" class="font-medium text-rose-700">
        {{ localValidationError }}
      </p>

      <div class="flex flex-wrap items-center justify-end gap-2">
        <BaseButton
          :data-testid="`cancel-pack-rule-btn-${line.id}`"
          type="button"
          variant="ghost"
          size="sm"
          :disabled="isSavingRule"
          @click="closeForm"
        >
          Cancelar
        </BaseButton>
        <BaseButton
          :data-testid="`save-pack-rule-btn-${line.id}`"
          type="button"
          variant="primary"
          size="sm"
          :loading="isSavingRule"
          :disabled="isSessionReadonly"
          @click="onSaveRule"
        >
          Guardar Regla de Empaque
        </BaseButton>
      </div>
    </div>
  </div>
</template>
