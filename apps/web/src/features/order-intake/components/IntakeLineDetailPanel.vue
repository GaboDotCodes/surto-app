<script setup lang="ts">
import { ref, watch } from 'vue'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import BaseInput from '@/components/atoms/BaseInput.vue'
import { formatCop, parseOptionalNumber, resolveAlegraDisplayPrice } from '@/utils/formatters'
import { useOrderIntakeContext } from '../context/orderIntakeContext'
import IntakeLineLookupBadges from './IntakeLineLookupBadges.vue'
import PackagingRulePanel from './PackagingRulePanel.vue'
import WebSuggestionCard from './WebSuggestionCard.vue'

const {
  selectedLine,
  isSessionReadonly,
  retryingLineId,
  enrichingLineId,
  defaultPriceListId,
  quickTaxOptions,
  updateLineDraft,
  selectLineTax,
  confirmAiTaxSuggestion,
  retryLineLookup,
  triggerLineEnrich,
  applySuggestedPrice,
  applyWebMetadata,
} = useOrderIntakeContext()

const draftName = ref('')
const draftPresentation = ref('')
const draftDescription = ref('')
const draftSalePrice = ref('')
const draftUnitCost = ref('')
const savedNotice = ref(false)

watch(
  selectedLine,
  (line, prevLine) => {
    if (!line || line.id !== prevLine?.id) {
      savedNotice.value = false
      draftName.value = line?.draftName ?? ''
      draftPresentation.value = line?.draftPresentation ?? ''
      draftDescription.value = line?.draftDescription ?? ''
      draftSalePrice.value = line?.draftSalePrice != null ? String(line.draftSalePrice) : ''
      draftUnitCost.value = line?.draftUnitCost != null ? String(line.draftUnitCost) : ''
      return
    }

    // Same line updated (e.g. live SSE lookup completion): only sync fields whose server value changed
    if (line.draftName !== prevLine.draftName) {
      draftName.value = line.draftName ?? ''
    }
    if (line.draftPresentation !== prevLine.draftPresentation) {
      draftPresentation.value = line.draftPresentation ?? ''
    }
    if (line.draftDescription !== prevLine.draftDescription) {
      draftDescription.value = line.draftDescription ?? ''
    }
    if (line.draftSalePrice !== prevLine.draftSalePrice) {
      draftSalePrice.value = line.draftSalePrice != null ? String(line.draftSalePrice) : ''
    }
    if (line.draftUnitCost !== prevLine.draftUnitCost) {
      draftUnitCost.value = line.draftUnitCost != null ? String(line.draftUnitCost) : ''
    }
  },
  { immediate: true },
)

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

    <div v-else class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
        <div>
          <p class="text-xs font-medium text-slate-500">Código de barras</p>
          <p class="font-mono text-sm font-semibold text-slate-900">{{ selectedLine.barcode }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <IntakeLineLookupBadges
            :line="selectedLine"
            :readonly="isSessionReadonly"
            :retrying="retryingLineId === selectedLine.id"
            @retry="retryLineLookup(selectedLine)"
          />
          <BaseBadge tone="neutral">{{ selectedLine.scannedQuantity }} uds.</BaseBadge>
        </div>
      </div>

      <PackagingRulePanel :line="selectedLine" />

      <div
        v-if="selectedLine.invoiceMatch"
        data-testid="detail-invoice-match-card"
        class="space-y-1 rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-950"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-semibold">Factura de Proveedor vinculada</p>
          <BaseBadge tone="info">IVA {{ selectedLine.invoiceMatch.taxPercent }}%</BaseBadge>
        </div>
        <p class="text-teal-900">
          <template v-if="selectedLine.invoiceMatch.appliedUnitsPerPack > 1">
            Prorrateo de Empaque Contenedor:
            <strong>
              {{ formatCop(selectedLine.invoiceMatch.rawUnitCost) }} ÷
              {{ selectedLine.invoiceMatch.appliedUnitsPerPack }} =
              {{ formatCop(selectedLine.invoiceMatch.proratedUnitCost) }} / ud.
            </strong>
          </template>
          <template v-else>
            Costo unitario de factura:
            <strong>{{ formatCop(selectedLine.invoiceMatch.proratedUnitCost) }}</strong>
          </template>
        </p>
      </div>

      <div
        v-if="selectedLine.taxSource === 'ai_suggested' && !selectedLine.aiTaxSuggestion?.confirmed"
        data-testid="detail-ai-tax-suggestion-card"
        class="space-y-2 rounded-lg border border-amber-300 bg-amber-50/80 p-3 text-xs text-amber-950"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <BaseBadge tone="warning">Sugerido por IA — confirmar</BaseBadge>
            <strong v-if="selectedLine.aiTaxSuggestion">
              IVA {{ selectedLine.aiTaxSuggestion.taxPercent }}%
            </strong>
          </div>
          <BaseButton
            data-testid="detail-confirm-ai-tax-btn"
            variant="primary"
            size="sm"
            :disabled="isSessionReadonly"
            @click="confirmAiTaxSuggestion(selectedLine.id)"
          >
            Confirmar IVA
          </BaseButton>
        </div>
        <p v-if="selectedLine.aiTaxSuggestion?.rationale" class="text-amber-900">
          {{ selectedLine.aiTaxSuggestion.rationale }}
        </p>
        <div v-if="quickTaxOptions.length > 0" class="flex flex-wrap items-center gap-1.5 pt-1">
          <span class="text-[11px] font-medium text-amber-900">O cambiar a:</span>
          <button
            v-for="tax in quickTaxOptions"
            :key="tax.id"
            type="button"
            :disabled="isSessionReadonly"
            class="rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors"
            :class="
              selectedLine.draftTaxId === tax.id
                ? 'border-teal-600 bg-teal-600 text-white'
                : 'border-amber-300 bg-white text-slate-700 hover:bg-amber-100'
            "
            @click="selectLineTax(selectedLine.id, tax.id)"
          >
            {{ tax.label }}
          </button>
        </div>
      </div>

      <div
        v-if="selectedLine.alegraLookupStatus === 'error' && selectedLine.alegraLookupError"
        data-testid="detail-lookup-error-banner"
        class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
      >
        <p class="font-semibold">Error consultando Alegra</p>
        <p class="mt-0.5">{{ selectedLine.alegraLookupError }}</p>
      </div>

      <div
        v-if="selectedLine.alegraSnapshot"
        data-testid="alegra-snapshot-summary"
        class="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs text-slate-700"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-semibold text-emerald-950">Ficha vigente en Alegra</p>
          <BaseBadge
            :tone="selectedLine.alegraSnapshot.status === 'inactive' ? 'danger' : 'success'"
          >
            {{
              selectedLine.alegraSnapshot.status === 'inactive'
                ? 'Inactivo en Alegra'
                : 'Activo en Alegra'
            }}
          </BaseBadge>
        </div>
        <p class="text-sm font-semibold text-slate-900">
          {{ selectedLine.alegraSnapshot.name }}
        </p>
        <p v-if="selectedLine.alegraSnapshot.description" class="text-slate-600">
          {{ selectedLine.alegraSnapshot.description }}
        </p>
        <div class="grid gap-2 pt-1 sm:grid-cols-2">
          <div>
            <span class="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Precio vigente
            </span>
            <span class="font-semibold text-slate-900">
              {{ formatCop(resolveAlegraDisplayPrice(selectedLine.alegraSnapshot, defaultPriceListId)) }}
            </span>
          </div>
          <div>
            <span class="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Costo unitario (unitCost)
            </span>
            <span class="font-semibold text-slate-900">
              {{ formatCop(selectedLine.alegraSnapshot.unitCost) }}
            </span>
          </div>
        </div>
        <div
          v-if="selectedLine.alegraSnapshot.taxes.length > 0"
          class="flex flex-wrap items-center gap-1 pt-0.5"
        >
          <span class="text-[11px] font-medium text-slate-500">Impuesto:</span>
          <BaseBadge
            v-for="tax in selectedLine.alegraSnapshot.taxes"
            :key="tax.id"
            tone="neutral"
          >
            {{ tax.name || `Impuesto #${tax.id}` }}
            <template v-if="tax.percentage != null"> ({{ tax.percentage }}%)</template>
          </BaseBadge>
        </div>
      </div>

      <WebSuggestionCard
        v-if="selectedLine.alegraLookupStatus !== 'pending'"
        :line="selectedLine"
        :default-price-list-id="defaultPriceListId"
        :readonly="isSessionReadonly"
        :enriching="enrichingLineId === selectedLine.id"
        @enrich="triggerLineEnrich(selectedLine.id)"
        @apply-price="applySuggestedPrice(selectedLine.id)"
        @apply-metadata="applyWebMetadata(selectedLine.id)"
      />

      <form class="space-y-4" @submit.prevent="onSaveDraft">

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

      <div
        v-if="selectedLine.origin === 'local_draft' && quickTaxOptions.length > 0"
        data-testid="assisted-tax-chips"
        class="space-y-1.5"
      >
        <span class="block text-xs font-medium text-slate-700">Impuesto Alegra (1 clic)</span>
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            v-for="tax in quickTaxOptions"
            :key="tax.id"
            :data-testid="`assisted-tax-btn-${tax.id}`"
            type="button"
            :disabled="isSessionReadonly"
            class="rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
            :class="
              selectedLine.draftTaxId === tax.id
                ? 'border-teal-600 bg-teal-600 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            "
            @click="selectLineTax(selectedLine.id, tax.id)"
          >
            {{
              tax.label.includes(tax.rateLabel) ? tax.label : `${tax.label} (${tax.rateLabel})`
            }}
          </button>
        </div>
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
    </div>
  </BaseCard>
</template>
