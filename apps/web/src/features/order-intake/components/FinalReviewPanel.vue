<script setup lang="ts">
import { reactive, watch } from 'vue'
import type { IntakeLine, SyncBatch } from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import { formatCop, parseOptionalNumber, resolveAlegraDisplayPrice } from '@/utils/formatters'
import { useOrderIntakeContext } from '../context/orderIntakeContext'
import PackagingRulePanel from './PackagingRulePanel.vue'
import SupplierInvoicePanel from './SupplierInvoicePanel.vue'
import WebSuggestionCard from './WebSuggestionCard.vue'

const {
  activeSession,
  isSessionReadonly,
  errorMessage,
  retryingLineId,
  enrichingLineId,
  defaultPriceListId,
  quickTaxOptions,
  draftLines,
  existingPendingLines,
  unlinkedPackHintLines,
  metadataWarningLines,
  errorLines,
  syncedLines,
  syncBatches,
  selectedSyncLineIds,
  confirmedReactivateLineIds,
  confirmedAmbiguousBatchIds,
  isSyncingBatch,
  retryingBatchId,
  latestSyncProgress,
  syncFeedbackMessage,
  closeFinalReview,
  toggleSyncLineSelection,
  selectAllPendingForSync,
  clearSyncSelection,
  toggleConfirmReactivate,
  toggleConfirmAmbiguousRetry,
  selectLineTax,
  confirmAiTaxSuggestion,
  updateLineDraft,
  retryLineLookup,
  triggerLineEnrich,
  applySuggestedPrice,
  applyWebMetadata,
  executeSync,
  retrySyncBatch,
  dismissError,
  dismissSyncFeedback,
} = useOrderIntakeContext()

interface LocalLineForm {
  draftName: string
  draftDescription: string
  draftSalePrice: string | number
  draftUnitCost: string | number
}

const localForms = reactive<Record<string, LocalLineForm>>({})

function resolveInitialUnitCost(line: IntakeLine): string {
  if (line.draftUnitCost != null) return String(line.draftUnitCost)
  if (line.alegraSnapshot?.unitCost != null) return String(line.alegraSnapshot.unitCost)
  if (line.origin === 'alegra_existing') return '0'
  return ''
}

function getFormForLine(line: IntakeLine): LocalLineForm {
  if (!localForms[line.id]) {
    const alegraPrice = resolveAlegraDisplayPrice(line.alegraSnapshot, defaultPriceListId.value)
    localForms[line.id] = {
      draftName: line.draftName ?? line.alegraSnapshot?.name ?? '',
      draftDescription: line.draftDescription ?? line.alegraSnapshot?.description ?? '',
      draftSalePrice:
        line.draftSalePrice != null
          ? String(line.draftSalePrice)
          : alegraPrice != null
            ? String(alegraPrice)
            : '',
      draftUnitCost: resolveInitialUnitCost(line),
    }
  }
  return localForms[line.id]!
}

watch(
  () => activeSession.value?.lines,
  (lines, prevLines) => {
    if (!lines) return
    const prevById = new Map((prevLines ?? []).map((item) => [item.id, item]))
    for (const line of lines) {
      if (!localForms[line.id]) {
        getFormForLine(line)
        continue
      }
      const prev = prevById.get(line.id)
      if (!prev) continue
      const form = localForms[line.id]!
      if (line.draftName !== prev.draftName && line.draftName != null) {
        form.draftName = line.draftName
      }
      if (line.draftDescription !== prev.draftDescription && line.draftDescription != null) {
        form.draftDescription = line.draftDescription
      }
      if (line.draftSalePrice !== prev.draftSalePrice && line.draftSalePrice != null) {
        form.draftSalePrice = String(line.draftSalePrice)
      }
      if (line.draftUnitCost !== prev.draftUnitCost && line.draftUnitCost != null) {
        form.draftUnitCost = String(line.draftUnitCost)
      }
    }
  },
  { immediate: true },
)

watch(defaultPriceListId, (nextPriceListId) => {
  const lines = activeSession.value?.lines
  if (!lines || !nextPriceListId) return
  for (const line of lines) {
    if (line.draftSalePrice != null || !line.alegraSnapshot) continue
    const form = localForms[line.id]
    if (!form) continue
    const resolvedPrice = resolveAlegraDisplayPrice(line.alegraSnapshot, nextPriceListId)
    if (resolvedPrice != null) {
      form.draftSalePrice = String(resolvedPrice)
    }
  }
})

async function saveQuickEdit(line: IntakeLine) {
  if (isSessionReadonly.value) return
  const form = getFormForLine(line)
  await updateLineDraft(line.id, {
    draftName: form.draftName.trim() || null,
    draftDescription: form.draftDescription.trim() || null,
    draftSalePrice: parseOptionalNumber(form.draftSalePrice),
    draftUnitCost: parseOptionalNumber(form.draftUnitCost),
  })
}

async function onExistingUnitCostChange(line: IntakeLine) {
  if (isSessionReadonly.value) return
  const form = getFormForLine(line)
  const parsed = parseOptionalNumber(form.draftUnitCost)
  if (parsed === null) {
    form.draftUnitCost = resolveInitialUnitCost(line)
    return
  }
  await updateLineDraft(line.id, { draftUnitCost: parsed })
}

function hasUnconfirmedAiTax(line: IntakeLine): boolean {
  return line.taxSource === 'ai_suggested' && line.aiTaxSuggestion?.confirmed !== true
}

async function toggleApprovedChanges(line: IntakeLine, checked: boolean) {
  if (isSessionReadonly.value) return
  await updateLineDraft(line.id, { approvedChanges: checked })
}

function hasZeroUnitCostWarning(line: IntakeLine): boolean {
  return line.draftUnitCost === null || line.draftUnitCost === 0
}

function isLineSelectedForSync(lineId: string): boolean {
  return selectedSyncLineIds.value.includes(lineId)
}

function isReactivateConfirmed(lineId: string): boolean {
  return confirmedReactivateLineIds.value.includes(lineId)
}

function batchHasAmbiguousAdjustment(batch: SyncBatch): boolean {
  return batch.items.some(
    (item) => item.action === 'adjust_inventory' && item.status === 'ambiguous_timeout',
  )
}

function isAmbiguousRetryConfirmed(batchId: string): boolean {
  return confirmedAmbiguousBatchIds.value.includes(batchId)
}

function canRetryBatch(batch: SyncBatch): boolean {
  return batch.status === 'partial_error' || batch.status === 'ambiguous_timeout'
}

function batchStatusLabel(status: SyncBatch['status']): string {
  switch (status) {
    case 'completed':
      return 'Completado'
    case 'in_progress':
      return 'En progreso'
    case 'partial_error':
      return 'Error parcial'
    case 'ambiguous_timeout':
      return 'Timeout ambiguo'
    default:
      return 'Pendiente'
  }
}

function batchStatusTone(status: SyncBatch['status']): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'completed':
      return 'success'
    case 'in_progress':
      return 'warning'
    case 'partial_error':
    case 'ambiguous_timeout':
      return 'danger'
    default:
      return 'neutral'
  }
}

function actionLabel(action: SyncBatch['items'][number]['action']): string {
  switch (action) {
    case 'create_item':
      return 'Crear Borrador de Producto'
    case 'update_item':
      return 'Actualizar Producto de Alegra'
    case 'adjust_inventory':
      return 'Ajuste de inventario (+in)'
  }
}
</script>

<template>
  <div v-if="activeSession" data-testid="final-review-panel" class="space-y-5">
    <!-- Top action & summary card -->
    <BaseCard
      title="Revisión Final"
      subtitle="Valida Borradores de Producto, impuestos, costos unitarios y deltas antes de emitir un Lote de Sincronización consolidado hacia Alegra."
    >
      <template #header>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton
            data-testid="back-to-scanning-btn"
            variant="secondary"
            size="sm"
            @click="closeFinalReview"
          >
            Volver al escaneo
          </BaseButton>
          <BaseButton
            data-testid="execute-sync-batch-btn"
            variant="primary"
            size="sm"
            :loading="isSyncingBatch"
            :disabled="
              isSessionReadonly || (draftLines.length === 0 && existingPendingLines.length === 0)
            "
            @click="executeSync"
          >
            {{
              selectedSyncLineIds.length > 0
                ? `Ejecutar Lote de Sincronización (${selectedSyncLineIds.length} selec.)`
                : 'Ejecutar Lote de Sincronización'
            }}
          </BaseButton>
        </div>
      </template>

      <div class="space-y-4">
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div class="flex flex-col justify-between rounded-lg border border-sky-200 bg-sky-50/70 p-3">
            <p class="text-xs font-medium text-sky-800">Borradores de Producto</p>
            <p class="mt-2 text-2xl font-bold text-sky-950">{{ draftLines.length }}</p>
          </div>
          <div class="flex flex-col justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
            <p class="text-xs font-medium text-emerald-800">Productos de Alegra pendientes</p>
            <p class="mt-2 text-2xl font-bold text-emerald-950">{{ existingPendingLines.length }}</p>
          </div>
          <div class="flex flex-col justify-between rounded-lg border border-amber-200 bg-amber-50/70 p-3">
            <p class="text-xs font-medium text-amber-800">Empaques sin vincular</p>
            <p class="mt-2 text-2xl font-bold text-amber-950">{{ unlinkedPackHintLines.length }}</p>
          </div>
          <div class="flex flex-col justify-between rounded-lg border border-amber-200 bg-amber-50/70 p-3">
            <p class="text-xs font-medium text-amber-800">Alertas de divergencia</p>
            <p class="mt-2 text-2xl font-bold text-amber-950">{{ metadataWarningLines.length }}</p>
          </div>
          <div class="flex flex-col justify-between rounded-lg border border-rose-200 bg-rose-50/70 p-3">
            <p class="text-xs font-medium text-rose-800">Errores y Reintentos</p>
            <p class="mt-2 text-2xl font-bold text-rose-950">{{ errorLines.length }}</p>
          </div>
          <div class="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p class="text-xs font-medium text-slate-600">Ya sincronizadas</p>
            <p class="mt-2 text-2xl font-bold text-slate-900">{{ syncedLines.length }}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div class="flex flex-wrap items-center gap-2">
            <span>
              {{
                selectedSyncLineIds.length > 0
                  ? `Sincronización parcial: ${selectedSyncLineIds.length} Línea(s) de Ingreso seleccionada(s)`
                  : 'Sin selección manual: se sincronizarán todas las Líneas de Ingreso pendientes.'
              }}
            </span>
          </div>
          <div class="flex items-center gap-2">
            <BaseButton
              variant="ghost"
              size="sm"
              :disabled="draftLines.length === 0 && existingPendingLines.length === 0"
              @click="selectAllPendingForSync"
            >
              Seleccionar todo
            </BaseButton>
            <BaseButton
              v-if="selectedSyncLineIds.length > 0"
              variant="ghost"
              size="sm"
              @click="clearSyncSelection"
            >
              Limpiar selección
            </BaseButton>
          </div>
        </div>

        <div
          v-if="latestSyncProgress && latestSyncProgress.status === 'in_progress'"
          data-testid="sync-progress-banner"
          class="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-950"
        >
          <p class="font-semibold">
            Sincronizando con Alegra ({{ latestSyncProgress.completedCount }}/{{
              latestSyncProgress.totalCount
            }})
          </p>
          <p v-if="latestSyncProgress.message" class="mt-0.5">{{ latestSyncProgress.message }}</p>
        </div>

        <div
          v-if="syncFeedbackMessage"
          data-testid="sync-feedback-banner"
          class="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950"
        >
          <span>{{ syncFeedbackMessage }}</span>
          <button
            type="button"
            class="font-semibold text-emerald-800 hover:underline"
            @click="dismissSyncFeedback"
          >
            Cerrar
          </button>
        </div>

        <div
          v-if="errorMessage"
          data-testid="final-review-error-banner"
          class="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
        >
          <span>{{ errorMessage }}</span>
          <button
            type="button"
            class="font-semibold text-rose-700 hover:underline"
            @click="dismissError"
          >
            Cerrar
          </button>
        </div>
      </div>
    </BaseCard>

    <!-- Factura de Proveedor (XML UBL 2.1 DIAN / ZIP) y Conciliación -->
    <SupplierInvoicePanel />

    <!-- Alertas de empaque sin vincular (Modo Auto & Modo Asistido) -->
    <BaseCard
      v-if="unlinkedPackHintLines.length > 0"
      data-testid="final-review-pack-alerts"
      title="Alertas de empaque sin vincular"
      subtitle="Empaques Contenedores detectados automáticamente. Vincula el código del sello para crear una Regla de Empaque o confirma venta por caja completa."
    >
      <div class="space-y-3">
        <div
          v-for="line in unlinkedPackHintLines"
          :key="line.id"
          :data-testid="`pack-alert-card-${line.id}`"
          class="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono font-semibold text-slate-900">{{ line.barcode }}</span>
              <span class="font-semibold text-slate-800">
                {{ line.draftName || line.alegraSnapshot?.name || 'Borrador de Producto' }}
              </span>
            </div>
            <BaseBadge tone="neutral">{{ line.scannedQuantity }} escaneadas</BaseBadge>
          </div>
          <PackagingRulePanel :line="line" />
        </div>
      </div>
    </BaseCard>

    <!-- Alertas de divergencia de metadata (only shown when warnings exist) -->
    <BaseCard
      v-if="metadataWarningLines.length > 0"
      data-testid="final-review-metadata-warnings"
      title="Alertas de divergencia de metadata"
      subtitle="Productos de Alegra cuyo nombre vigente es genérico o difiere de la Sugerencia Web."
    >
      <div class="space-y-3">
        <div
          v-for="line in metadataWarningLines"
          :key="line.id"
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs"
        >
          <div class="space-y-0.5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono font-semibold text-slate-900">{{ line.barcode }}</span>
              <BaseBadge tone="warning">Divergencia de metadata</BaseBadge>
            </div>
            <p class="text-slate-700">
              Alegra: <strong>{{ line.alegraSnapshot?.name || 'Sin nombre' }}</strong> → Sugerencia
              Web: <strong>{{ line.webSuggestion?.title || 'Sin título' }}</strong>
            </p>
          </div>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="isSessionReadonly || !line.webSuggestion"
            @click="applyWebMetadata(line.id)"
          >
            Aplicar título y descripción web
          </BaseButton>
        </div>
      </div>
    </BaseCard>

    <!-- Group 1: Borradores de Producto -->
    <BaseCard
      data-testid="final-review-drafts"
      title="Borradores de Producto por crear en Alegra"
      subtitle="Completa nombre, precio de venta, costo unitario y elige el impuesto real de Alegra en 1 clic."
    >
      <div
        v-if="draftLines.length === 0"
        class="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-500"
      >
        No hay <strong>Borradores de Producto</strong> pendientes por crear.
      </div>

      <div v-else class="space-y-4">
        <div
          v-for="line in draftLines"
          :key="line.id"
          :data-testid="`draft-review-card-${line.id}`"
          class="space-y-3 rounded-lg border p-4"
          :class="
            hasUnconfirmedAiTax(line)
              ? 'border-amber-300 bg-amber-50/20'
              : 'border-slate-200 bg-white'
          "
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
              <input
                :data-testid="`sync-select-${line.id}`"
                type="checkbox"
                :checked="isLineSelectedForSync(line.id)"
                :disabled="isSessionReadonly"
                class="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                @change="toggleSyncLineSelection(line.id)"
              />
              <span class="font-mono">{{ line.barcode }}</span>
              <span class="text-sm font-semibold text-slate-900">
                {{ line.draftName || 'Borrador sin nombre' }}
              </span>
              <BaseBadge tone="info">Borrador de Producto</BaseBadge>
              <BaseBadge tone="neutral">Cantidad inicial: {{ line.scannedQuantity }} uds.</BaseBadge>
            </label>

            <div class="flex flex-wrap items-center gap-1.5">
              <BaseBadge
                v-if="hasUnconfirmedAiTax(line)"
                :data-testid="`unconfirmed-ai-tax-badge-${line.id}`"
                tone="warning"
              >
                Confirmar IVA antes de sincronizar
              </BaseBadge>
              <BaseBadge v-if="!line.draftName || line.draftSalePrice == null" tone="danger">
                Falta nombre o precio de venta
              </BaseBadge>
            </div>
          </div>

          <div
            v-if="line.invoiceMatch"
            :data-testid="`draft-invoice-match-${line.id}`"
            class="rounded-md border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-950"
          >
            <p class="font-semibold">
              Costo e IVA cargados desde Factura de Proveedor (IVA {{ line.invoiceMatch.taxPercent }}%)
            </p>
            <p class="mt-0.5 text-teal-900">
              <template v-if="line.invoiceMatch.appliedUnitsPerPack > 1">
                Prorrateo de Empaque Contenedor:
                <strong>
                  {{ formatCop(line.invoiceMatch.rawUnitCost) }} ÷
                  {{ line.invoiceMatch.appliedUnitsPerPack }} =
                  {{ formatCop(line.invoiceMatch.proratedUnitCost) }} / ud.
                </strong>
              </template>
              <template v-else>
                Costo unitario de factura:
                <strong>{{ formatCop(line.invoiceMatch.proratedUnitCost) }}</strong>
              </template>
            </p>
          </div>

          <div
            v-if="hasZeroUnitCostWarning(line)"
            :data-testid="`zero-cost-warning-${line.id}`"
            class="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
          >
            <strong>Advertencia suave:</strong> este Borrador de Producto tiene costo unitario en
            $0. Puedes sincronizar así, pero conviene registrar el costo real para proteger el costo
            promedio en Alegra.
          </div>

          <PackagingRulePanel v-if="line.packagingRule" :line="line" />

          <WebSuggestionCard
            v-if="line.webEnrichStatus !== 'idle'"
            :line="line"
            :default-price-list-id="defaultPriceListId"
            :readonly="isSessionReadonly"
            :enriching="enrichingLineId === line.id"
            @enrich="triggerLineEnrich(line.id)"
            @apply-price="applySuggestedPrice(line.id)"
            @apply-metadata="applyWebMetadata(line.id)"
          />

          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Nombre</label>
              <input
                :data-testid="`review-name-${line.id}`"
                v-model="getFormForLine(line).draftName"
                type="text"
                :disabled="isSessionReadonly"
                placeholder="Nombre del producto"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Descripción</label>
              <input
                :data-testid="`review-description-${line.id}`"
                v-model="getFormForLine(line).draftDescription"
                type="text"
                :disabled="isSessionReadonly"
                placeholder="Presentación / detalle"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Precio de venta (COP)</label>
              <input
                :data-testid="`review-sale-price-${line.id}`"
                v-model="getFormForLine(line).draftSalePrice"
                type="number"
                min="0"
                :disabled="isSessionReadonly"
                placeholder="Ej. 8500"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Costo unitario (COP)</label>
              <input
                :data-testid="`review-unit-cost-${line.id}`"
                v-model="getFormForLine(line).draftUnitCost"
                type="number"
                min="0"
                :disabled="isSessionReadonly"
                placeholder="Ej. 4800"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div
            v-if="line.taxSource === 'ai_suggested' && !line.aiTaxSuggestion?.confirmed"
            :data-testid="`ai-tax-suggestion-banner-${line.id}`"
            class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-950"
          >
            <div class="space-y-0.5">
              <div class="flex flex-wrap items-center gap-1.5">
                <BaseBadge tone="warning">Sugerido por IA — confirmar</BaseBadge>
                <strong v-if="line.aiTaxSuggestion">
                  IVA {{ line.aiTaxSuggestion.taxPercent }}%
                </strong>
              </div>
              <p v-if="line.aiTaxSuggestion?.rationale" class="text-amber-900">
                {{ line.aiTaxSuggestion.rationale }}
              </p>
            </div>
            <BaseButton
              :data-testid="`confirm-ai-tax-btn-${line.id}`"
              variant="primary"
              size="sm"
              :disabled="isSessionReadonly"
              @click="confirmAiTaxSuggestion(line.id)"
            >
              Confirmar IVA
            </BaseButton>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-medium text-slate-600">Impuesto Alegra (1 clic):</span>
              <button
                v-for="tax in quickTaxOptions"
                :key="tax.id"
                :data-testid="`tax-btn-${line.id}-${tax.id}`"
                type="button"
                :disabled="isSessionReadonly"
                class="rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
                :class="
                  line.draftTaxId === tax.id
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                "
                @click="selectLineTax(line.id, tax.id)"
              >
                {{
                  tax.label.includes(tax.rateLabel)
                    ? tax.label
                    : `${tax.label} (${tax.rateLabel})`
                }}
              </button>
              <span v-if="quickTaxOptions.length === 0" class="text-xs text-slate-400">
                Sin impuestos configurados en Configuración de Alegra
              </span>
            </div>

            <BaseButton
              :data-testid="`save-review-line-${line.id}`"
              variant="secondary"
              size="sm"
              :disabled="isSessionReadonly"
              @click="saveQuickEdit(line)"
            >
              Guardar cambios
            </BaseButton>
          </div>
        </div>
      </div>
    </BaseCard>

    <!-- Group 2: Productos de Alegra pendientes -->
    <BaseCard
      data-testid="final-review-existing"
      title="Productos de Alegra con delta de stock o cambios aprobados"
      subtitle="Los deltas positivos se enviarán en un único ajuste consolidado reutilizando el costo vigente en Alegra salvo que indiques otro."
    >
      <div
        v-if="existingPendingLines.length === 0"
        class="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-500"
      >
        No hay <strong>Productos de Alegra</strong> con unidades pendientes o cambios aprobados.
      </div>

      <div v-else class="space-y-4">
        <div
          v-for="line in existingPendingLines"
          :key="line.id"
          :data-testid="`existing-review-card-${line.id}`"
          class="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="inline-flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-800">
              <input
                :data-testid="`sync-select-${line.id}`"
                type="checkbox"
                :checked="isLineSelectedForSync(line.id)"
                :disabled="isSessionReadonly"
                class="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                @change="toggleSyncLineSelection(line.id)"
              />
              <span class="font-mono">{{ line.barcode }}</span>
              <span class="text-sm font-semibold text-slate-900">
                {{ line.alegraSnapshot?.name ?? line.draftName ?? 'Producto de Alegra' }}
              </span>
              <BaseBadge tone="success">Producto de Alegra</BaseBadge>
              <BaseBadge
                v-if="line.alegraSnapshot?.status === 'inactive'"
                tone="danger"
              >
                Inactivo en Alegra
              </BaseBadge>
              <BaseBadge v-if="line.hasMetadataWarning" tone="warning">
                Divergencia de metadata
              </BaseBadge>
            </label>

            <div class="flex flex-wrap items-center gap-3 text-xs">
              <BaseBadge v-if="line.scannedQuantity > line.syncedQuantity" tone="info">
                Delta: +{{ line.scannedQuantity - line.syncedQuantity }} uds.
              </BaseBadge>
              <label class="inline-flex items-center gap-1.5 text-slate-600">
                <span class="font-medium">Costo ajuste (COP):</span>
                <input
                  :data-testid="`existing-unit-cost-${line.id}`"
                  v-model="getFormForLine(line).draftUnitCost"
                  type="number"
                  min="0"
                  :disabled="isSessionReadonly"
                  class="w-28 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none disabled:bg-slate-100"
                  @change="onExistingUnitCostChange(line)"
                />
              </label>
            </div>
          </div>

          <PackagingRulePanel v-if="line.packagingRule" :line="line" />

          <div
            v-if="line.invoiceMatch"
            :data-testid="`existing-invoice-match-${line.id}`"
            class="rounded-md border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-950"
          >
            <p class="font-semibold">
              Costo e IVA desde Factura de Proveedor (IVA {{ line.invoiceMatch.taxPercent }}%)
            </p>
            <p class="mt-0.5 text-teal-900">
              <template v-if="line.invoiceMatch.appliedUnitsPerPack > 1">
                Prorrateo:
                <strong>
                  {{ formatCop(line.invoiceMatch.rawUnitCost) }} ÷
                  {{ line.invoiceMatch.appliedUnitsPerPack }} =
                  {{ formatCop(line.invoiceMatch.proratedUnitCost) }} / ud.
                </strong>
              </template>
              <template v-else>
                Costo unitario de factura:
                <strong>{{ formatCop(line.invoiceMatch.proratedUnitCost) }}</strong>
              </template>
            </p>
          </div>

          <WebSuggestionCard
            :line="line"
            :default-price-list-id="defaultPriceListId"
            :readonly="isSessionReadonly"
            :enriching="enrichingLineId === line.id"
            @enrich="triggerLineEnrich(line.id)"
            @apply-price="applySuggestedPrice(line.id)"
            @apply-metadata="applyWebMetadata(line.id)"
          />

          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label class="inline-flex items-center gap-2 font-medium text-slate-700">
              <input
                :data-testid="`approve-changes-${line.id}`"
                type="checkbox"
                :checked="line.approvedChanges"
                :disabled="isSessionReadonly"
                class="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                @change="toggleApprovedChanges(line, ($event.target as HTMLInputElement).checked)"
              />
              Aprobar actualización de ficha en Alegra (nombre, descripción o precio)
            </label>
          </div>

          <div
            v-if="line.approvedChanges && line.alegraSnapshot?.status === 'inactive'"
            class="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-950"
          >
            <label class="inline-flex items-start gap-2 font-medium">
              <input
                :data-testid="`confirm-reactivate-${line.id}`"
                type="checkbox"
                :checked="isReactivateConfirmed(line.id)"
                :disabled="isSessionReadonly"
                class="mt-0.5 h-4 w-4 rounded border-rose-400 text-rose-600 focus:ring-rose-600"
                @change="toggleConfirmReactivate(line.id)"
              />
              <span>
                Este <strong>Producto de Alegra</strong> está inactivo. Confirmo reactivarlo
                (<code>status: active</code>) al enviar la actualización de ficha.
              </span>
            </label>
          </div>

          <div v-if="line.approvedChanges" class="grid gap-3 pt-1 sm:grid-cols-2 lg:grid-cols-4">
            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Nuevo nombre</label>
              <input
                v-model="getFormForLine(line).draftName"
                type="text"
                :disabled="isSessionReadonly"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Nueva descripción</label>
              <input
                v-model="getFormForLine(line).draftDescription"
                type="text"
                :disabled="isSessionReadonly"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-xs font-medium text-slate-600">Precio lista principal (COP)</label>
              <input
                v-model="getFormForLine(line).draftSalePrice"
                type="number"
                min="0"
                :disabled="isSessionReadonly"
                class="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
              />
            </div>
            <div class="flex items-end justify-end">
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="isSessionReadonly"
                @click="saveQuickEdit(line)"
              >
                Guardar edición
              </BaseButton>
            </div>
          </div>
        </div>
      </div>
    </BaseCard>

    <!-- Group 3: Errores y Reintentos -->
    <BaseCard
      data-testid="final-review-errors"
      title="Errores y Reintentos"
      subtitle="Líneas de Ingreso con fallos de consulta o sincronización."
    >
      <div
        v-if="errorLines.length === 0"
        class="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-500"
      >
        No hay líneas con error en esta Sesión de Ingreso.
      </div>

      <ul v-else class="divide-y divide-slate-100">
        <li
          v-for="line in errorLines"
          :key="line.id"
          class="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
        >
          <div>
            <p class="font-mono font-semibold text-slate-900">
              {{ line.barcode }} · {{ line.draftName ?? line.alegraSnapshot?.name ?? 'Sin nombre' }}
            </p>
            <p class="mt-0.5 text-rose-700">
              {{ line.syncError ?? line.alegraLookupError ?? 'Error pendiente de revisión' }}
            </p>
          </div>
          <BaseButton
            v-if="line.alegraLookupStatus === 'error'"
            :data-testid="`retry-alegra-lookup-${line.id}`"
            variant="secondary"
            size="sm"
            :loading="retryingLineId === line.id"
            :disabled="isSessionReadonly"
            @click="retryLineLookup(line)"
          >
            Reintentar consulta Alegra
          </BaseButton>
        </li>
      </ul>
    </BaseCard>

    <!-- Group 4: Historial de Lotes de Sincronización -->
    <BaseCard
      data-testid="sync-batches-history"
      title="Historial de Lotes de Sincronización"
      subtitle="Trazabilidad de creaciones, actualizaciones y ajustes consolidados enviados a Alegra."
    >
      <div
        v-if="syncBatches.length === 0"
        class="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-500"
      >
        Todavía no se ha ejecutado ningún <strong>Lote de Sincronización</strong> en esta sesión.
      </div>

      <div v-else class="space-y-4">
        <div
          v-for="batch in syncBatches"
          :key="batch.id"
          :data-testid="`sync-batch-card-${batch.id}`"
          class="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span class="font-mono font-semibold text-slate-900">
                Lote {{ batch.id.slice(0, 8) }}
              </span>
              <BaseBadge :tone="batchStatusTone(batch.status)">
                {{ batchStatusLabel(batch.status) }}
              </BaseBadge>
              <BaseBadge v-if="batch.alegraAdjustmentId" tone="success">
                Ajuste Alegra #{{ batch.alegraAdjustmentId }}
              </BaseBadge>
            </div>

            <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Creados: {{ batch.summary.createdCount }}</span>
              <span>· Actualizados: {{ batch.summary.updatedCount }}</span>
              <span>· Ajustados: {{ batch.summary.adjustedCount }}</span>
              <span v-if="batch.summary.failedCount > 0" class="font-semibold text-rose-700">
                · Fallidos: {{ batch.summary.failedCount }}
              </span>
              <span v-if="batch.summary.ambiguousCount > 0" class="font-semibold text-amber-800">
                · Ambiguos: {{ batch.summary.ambiguousCount }}
              </span>
            </div>
          </div>

          <div
            v-if="batchHasAmbiguousAdjustment(batch)"
            class="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
          >
            <p class="font-semibold">
              Alerta de timeout ambiguo en ajuste de inventario
            </p>
            <p class="mt-0.5">
              Verifica primero en Alegra si el ajuste de inventario ya quedó registrado antes de
              reenviar, para evitar duplicar existencias.
            </p>
            <label class="mt-2 inline-flex items-start gap-2 font-medium">
              <input
                :data-testid="`confirm-ambiguous-retry-${batch.id}`"
                type="checkbox"
                :checked="isAmbiguousRetryConfirmed(batch.id)"
                :disabled="isSessionReadonly"
                class="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-700"
                @change="toggleConfirmAmbiguousRetry(batch.id)"
              />
              <span>
                Verifiqué en Alegra que el ajuste no se aplicó y confirmo reenviar el ajuste de
                inventario.
              </span>
            </label>
          </div>

          <ul v-if="batch.items.length > 0" class="divide-y divide-slate-100 text-xs">
            <li
              v-for="item in batch.items"
              :key="item.id"
              class="flex flex-wrap items-center justify-between gap-2 py-1.5"
            >
              <div>
                <span class="font-mono font-semibold text-slate-900">{{ item.barcode }}</span>
                <span class="ml-2 text-slate-600">{{ actionLabel(item.action) }}</span>
                <span v-if="item.quantityDelta > 0" class="ml-1 text-slate-500">
                  (+{{ item.quantityDelta }} uds.)
                </span>
                <p v-if="item.errorMessage" class="mt-0.5 text-rose-700">{{ item.errorMessage }}</p>
              </div>
              <BaseBadge
                :tone="
                  item.status === 'completed'
                    ? 'success'
                    : item.status === 'ambiguous_timeout'
                      ? 'warning'
                      : item.status === 'failed'
                        ? 'danger'
                        : 'neutral'
                "
              >
                {{ item.status }}
              </BaseBadge>
            </li>
          </ul>

          <div v-if="canRetryBatch(batch)" class="flex justify-end">
            <BaseButton
              :data-testid="`retry-batch-${batch.id}`"
              variant="primary"
              size="sm"
              :loading="retryingBatchId === batch.id"
              :disabled="
                isSessionReadonly ||
                (batchHasAmbiguousAdjustment(batch) && !isAmbiguousRetryConfirmed(batch.id))
              "
              @click="retrySyncBatch(batch.id)"
            >
              Reintentar fallidos
            </BaseButton>
          </div>
        </div>
      </div>
    </BaseCard>
  </div>
</template>
