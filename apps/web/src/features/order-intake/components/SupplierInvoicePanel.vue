<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type {
  IntakeLine,
  InvoiceLineMatchType,
  InvoiceMatchCandidate,
  InvoiceReconciliationStatus,
} from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import { formatCop } from '@/utils/formatters'
import { useOrderIntakeContext } from '../context/orderIntakeContext'

const {
  activeSession,
  isSessionReadonly,
  aiConfigured,
  supplierInvoice,
  invoiceMatchSuggestions,
  isUploadingInvoice,
  invoiceUploadError,
  matchingInvoiceLineId,
  uploadSupplierInvoice,
  confirmInvoiceLineMatch,
  dismissInvoiceUploadError,
} = useOrderIntakeContext()

const acceptedFileTypes = computed(() =>
  aiConfigured.value
    ? '.xml,.zip,.pdf,.png,.jpg,.jpeg,.webp,application/xml,text/xml,application/zip,application/pdf,image/png,image/jpeg,image/webp'
    : '.xml,.zip,application/xml,text/xml,application/zip',
)

const panelTitle = computed(() =>
  aiConfigured.value
    ? 'Adjuntar Factura de Proveedor (XML/ZIP DIAN o PDF/Imagen con IA)'
    : 'Factura de Proveedor (XML UBL 2.1 DIAN / ZIP)',
)

const fileInputRef = ref<HTMLInputElement | null>(null)
const rememberMappingByLine = reactive<Record<string, boolean>>({})

function getRememberMapping(intakeLineId: string): boolean {
  if (rememberMappingByLine[intakeLineId] === undefined) {
    rememberMappingByLine[intakeLineId] = true
  }
  return rememberMappingByLine[intakeLineId]!
}

function setRememberMapping(intakeLineId: string, value: boolean) {
  rememberMappingByLine[intakeLineId] = value
}

const intakeLineById = computed(() => {
  const map = new Map<string, IntakeLine>()
  for (const line of activeSession.value?.lines ?? []) {
    map.set(line.id, line)
  }
  return map
})

const unmatchedLinesWithSuggestions = computed<
  Array<{ line: IntakeLine; candidates: InvoiceMatchCandidate[] }>
>(() => {
  const entries: Array<{ line: IntakeLine; candidates: InvoiceMatchCandidate[] }> = []
  for (const line of activeSession.value?.lines ?? []) {
    const candidates = invoiceMatchSuggestions.value[line.id]
    if (candidates && candidates.length > 0) {
      entries.push({ line, candidates })
    }
  }
  return entries
})

function triggerFilePicker() {
  if (isSessionReadonly.value || isUploadingInvoice.value) return
  fileInputRef.value?.click()
}

async function handleFileChange(event: Event) {
  const target = event.target as HTMLInputElement | null
  const file = target?.files?.[0]
  if (!file) return
  await uploadSupplierInvoice(file)
  if (target) {
    target.value = ''
  }
}

function matchTypeLabel(type: InvoiceLineMatchType): string {
  switch (type) {
    case 'exact':
      return 'Cruce exacto'
    case 'mapped':
      return 'Mapeo de SKU'
    case 'confirmed':
      return 'Confirmado'
    case 'suggested':
      return 'Sugerido'
    default:
      return 'Sin cruce'
  }
}

function matchTypeTone(type: InvoiceLineMatchType): 'success' | 'info' | 'warning' | 'neutral' {
  switch (type) {
    case 'exact':
    case 'confirmed':
      return 'success'
    case 'mapped':
      return 'info'
    case 'suggested':
      return 'warning'
    default:
      return 'neutral'
  }
}

function reconciliationLabel(status: InvoiceReconciliationStatus, diff: number): string {
  switch (status) {
    case 'matched':
      return 'Conciliado'
    case 'shortage':
      return `Faltante (${diff})`
    case 'excess':
      return `Sobrante (+${diff})`
    case 'unmatched_invoice':
      return 'No escaneado'
    case 'unmatched_scan':
      return 'Sin línea en factura'
  }
}

function reconciliationTone(
  status: InvoiceReconciliationStatus,
): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'matched':
      return 'success'
    case 'shortage':
      return 'danger'
    case 'excess':
      return 'warning'
    case 'unmatched_invoice':
      return 'warning'
    default:
      return 'neutral'
  }
}

async function onConfirmCandidate(intakeLineId: string, candidate: InvoiceMatchCandidate) {
  const rememberMapping = candidate.supplierSku ? getRememberMapping(intakeLineId) : false
  await confirmInvoiceLineMatch(candidate.invoiceLineId, intakeLineId, {
    rememberMapping,
  })
}
</script>

<template>
  <BaseCard
    data-testid="supplier-invoice-panel"
    :title="panelTitle"
    subtitle="Adjunta la Factura de Proveedor como fuente prioritaria de costo unitario e impuesto IVA por producto y concilia cantidades facturadas frente a las escaneadas."
  >
    <template #header>
      <div class="flex flex-wrap items-center gap-2">
        <input
          ref="fileInputRef"
          data-testid="supplier-invoice-file-input"
          type="file"
          :accept="acceptedFileTypes"
          class="hidden"
          :disabled="isSessionReadonly || isUploadingInvoice"
          @change="handleFileChange"
        />
        <BaseButton
          data-testid="upload-supplier-invoice-btn"
          variant="secondary"
          size="sm"
          :loading="isUploadingInvoice"
          :disabled="isSessionReadonly"
          @click="triggerFilePicker"
        >
          {{
            supplierInvoice
              ? 'Reemplazar Factura de Proveedor'
              : aiConfigured
                ? 'Subir Factura (XML/ZIP o PDF/Imagen)'
                : 'Subir Factura de Proveedor (.xml / .zip)'
          }}
        </BaseButton>
      </div>
    </template>

    <div class="space-y-4">
      <div
        v-if="!aiConfigured"
        data-testid="invoice-ai-required-notice"
        class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
      >
        La carga de <strong>Facturas de Proveedor</strong> en <strong>PDF o imagen</strong>
        requiere configurar un proveedor de IA (<code>LLM_PROVIDER</code> en el backend). Las
        facturas electrónicas <strong>XML/ZIP DIAN</strong> siguen funcionando de forma 100%
        determinista sin IA.
      </div>

      <div
        v-if="invoiceUploadError"
        data-testid="supplier-invoice-error-banner"
        class="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
      >
        <span>{{ invoiceUploadError }}</span>
        <button
          type="button"
          class="font-semibold text-rose-700 hover:underline"
          @click="dismissInvoiceUploadError"
        >
          Cerrar
        </button>
      </div>

      <div
        v-if="!supplierInvoice"
        class="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-xs text-slate-600"
      >
        Aún no hay una <strong>Factura de Proveedor</strong> adjunta a esta
        <strong>Sesión de Ingreso</strong>.
        <template v-if="aiConfigured">
          Sube el archivo <strong>XML UBL 2.1 / ZIP DIAN</strong> o un documento
          <strong>PDF / imagen</strong> con asistencia IA para autocompletar costos, prorratear
          <strong>Empaques Contenedores</strong> y asignar el IVA real (0%, 5%, 19%).
        </template>
        <template v-else>
          Sube el XML UBL 2.1 DIAN o el ZIP del correo del proveedor para autocompletar costos,
          prorratear <strong>Empaques Contenedores</strong> y asignar el IVA real (0%, 5%, 19%).
        </template>
      </div>

      <template v-else>
        <!-- Metadata del comprobante -->
        <div class="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs sm:grid-cols-4">
          <div>
            <p class="text-[11px] font-medium uppercase tracking-wide text-slate-500">Proveedor</p>
            <p class="mt-0.5 font-semibold text-slate-900">
              {{ supplierInvoice.supplierName || 'Sin nombre' }}
            </p>
            <p v-if="supplierInvoice.supplierId" class="font-mono text-[11px] text-slate-600">
              NIT: {{ supplierInvoice.supplierId }}
            </p>
          </div>
          <div>
            <p class="text-[11px] font-medium uppercase tracking-wide text-slate-500">Factura</p>
            <p class="mt-0.5 font-mono font-semibold text-slate-900">
              {{ supplierInvoice.invoiceNumber || 'Sin número' }}
            </p>
            <p v-if="supplierInvoice.issueDate" class="text-[11px] text-slate-600">
              Fecha: {{ supplierInvoice.issueDate }}
            </p>
          </div>
          <div>
            <p class="text-[11px] font-medium uppercase tracking-wide text-slate-500">Archivo</p>
            <p class="mt-0.5 truncate font-medium text-slate-800" :title="supplierInvoice.fileName">
              {{ supplierInvoice.fileName }}
            </p>
            <p class="text-[11px] uppercase text-slate-500">{{ supplierInvoice.sourceType }}</p>
          </div>
          <div>
            <p class="text-[11px] font-medium uppercase tracking-wide text-slate-500">Cruce</p>
            <p class="mt-0.5 font-semibold text-slate-900">
              {{ supplierInvoice.reconciliation.matchedCount }} /
              {{ supplierInvoice.reconciliation.totalInvoiceLines }} Líneas de Factura
            </p>
          </div>
        </div>

        <!-- Banner de conciliación -->
        <div
          data-testid="invoice-reconciliation-banner"
          class="rounded-lg border px-3 py-2.5 text-xs"
          :class="
            supplierInvoice.reconciliation.hasDiscrepancies
              ? 'border-amber-300 bg-amber-50 text-amber-950'
              : 'border-emerald-200 bg-emerald-50 text-emerald-950'
          "
        >
          <p class="font-semibold">
            <template v-if="supplierInvoice.reconciliation.hasDiscrepancies">
              Alerta de conciliación: {{ supplierInvoice.reconciliation.discrepancyCount }}
              discrepancia(s) detectada(s) entre las cantidades facturadas y las escaneadas
              <template v-if="supplierInvoice.reconciliation.unmatchedInvoiceLinesCount > 0">
                ({{ supplierInvoice.reconciliation.unmatchedInvoiceLinesCount }} Línea(s) de Factura
                sin cruce)
              </template>
              <template v-if="supplierInvoice.reconciliation.unmatchedScannedLinesCount > 0">
                ({{ supplierInvoice.reconciliation.unmatchedScannedLinesCount }} producto(s)
                escaneado(s) sin línea en factura)
              </template>
              .
            </template>
            <template v-else>
              Conciliación completa: todas las Líneas de Factura coinciden con las cantidades
              escaneadas.
            </template>
          </p>
        </div>

        <!-- Productos escaneados sin línea en la Factura de Proveedor (unmatched_scan) -->
        <div
          v-if="supplierInvoice.reconciliation.unmatchedScannedLinesCount > 0"
          data-testid="unmatched-scanned-lines-alert"
          class="space-y-2 rounded-lg border border-rose-300 bg-rose-50/70 p-3 text-xs text-rose-950"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="font-semibold">
              Productos escaneados sin línea en la Factura de Proveedor ({{
                supplierInvoice.reconciliation.unmatchedScannedLinesCount
              }})
            </p>
            <BaseBadge tone="danger">Sin línea en factura</BaseBadge>
          </div>
          <p class="text-[11px] text-rose-900">
            Estas <strong>Líneas de Ingreso</strong> fueron escaneadas en mostrador pero no tienen
            una <strong>Línea de Factura</strong> vinculada. Verifica si corresponden a mercancía
            extra sin facturar o vincula una sugerencia de cruce abajo.
          </p>
          <ul class="divide-y divide-rose-200/70 rounded-md border border-rose-200 bg-white">
            <li
              v-for="extra in supplierInvoice.reconciliation.unmatchedScannedLines"
              :key="extra.intakeLineId"
              :data-testid="`unmatched-scan-item-${extra.intakeLineId}`"
              class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-mono font-semibold text-slate-900">{{ extra.barcode }}</span>
                <span class="font-medium text-slate-800">
                  {{ extra.name || 'Producto sin nombre' }}
                </span>
              </div>
              <BaseBadge tone="warning">Escaneadas: {{ extra.scannedQuantity }} uds.</BaseBadge>
            </li>
          </ul>
        </div>

        <!-- Tabla de Líneas de Factura -->
        <div class="overflow-x-auto rounded-lg border border-slate-200">
          <table
            data-testid="supplier-invoice-lines-table"
            class="min-w-full divide-y divide-slate-200 text-left text-xs"
          >
            <thead class="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th class="px-3 py-2">Línea de Factura</th>
                <th class="px-3 py-2">Facturada vs Escaneada</th>
                <th class="px-3 py-2">Costo unitario / Prorrateo</th>
                <th class="px-3 py-2">IVA</th>
                <th class="px-3 py-2">Estado</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 bg-white">
              <tr
                v-for="invLine in supplierInvoice.lines"
                :key="invLine.id"
                :data-testid="`invoice-line-row-${invLine.id}`"
              >
                <td class="px-3 py-2.5 align-top">
                  <p class="font-semibold text-slate-900">{{ invLine.description }}</p>
                  <div class="mt-0.5 flex flex-wrap gap-2 font-mono text-[11px] text-slate-500">
                    <span v-if="invLine.supplierSku">SKU: {{ invLine.supplierSku }}</span>
                    <span v-if="invLine.gtin">GTIN: {{ invLine.gtin }}</span>
                  </div>
                  <p
                    v-if="invLine.matchedIntakeLineId && intakeLineById.get(invLine.matchedIntakeLineId)"
                    class="mt-1 text-[11px] text-teal-800"
                  >
                    Vinculada a:
                    <span class="font-mono font-semibold">
                      {{ intakeLineById.get(invLine.matchedIntakeLineId)?.barcode }}
                    </span>
                  </p>
                </td>
                <td class="px-3 py-2.5 align-top whitespace-nowrap">
                  <p class="font-semibold text-slate-900">
                    Fact: {{ invLine.invoicedQuantity }}
                    <span class="font-normal text-slate-500">
                      · Esc: {{ invLine.scannedComparableQuantity }}
                    </span>
                  </p>
                  <p
                    v-if="invLine.appliedUnitsPerPack > 1"
                    class="text-[11px] text-slate-500"
                  >
                    Equiv. en Empaque Contenedor (×{{ invLine.appliedUnitsPerPack }})
                  </p>
                </td>
                <td class="px-3 py-2.5 align-top whitespace-nowrap">
                  <p class="font-semibold text-slate-900">{{ formatCop(invLine.unitCost) }}</p>
                  <p
                    v-if="invLine.appliedUnitsPerPack > 1 && invLine.proratedUnitCost != null"
                    :data-testid="`invoice-line-proration-${invLine.id}`"
                    class="mt-0.5 font-medium text-teal-800"
                  >
                    {{ formatCop(invLine.unitCost) }} ÷ {{ invLine.appliedUnitsPerPack }} =
                    {{ formatCop(invLine.proratedUnitCost) }} / ud.
                  </p>
                </td>
                <td class="px-3 py-2.5 align-top whitespace-nowrap">
                  <BaseBadge tone="neutral">{{ invLine.taxPercent }}%</BaseBadge>
                </td>
                <td class="px-3 py-2.5 align-top">
                  <div class="flex flex-wrap gap-1">
                    <BaseBadge :tone="matchTypeTone(invLine.matchType)">
                      {{ matchTypeLabel(invLine.matchType) }}
                    </BaseBadge>
                    <BaseBadge :tone="reconciliationTone(invLine.reconciliationStatus)">
                      {{
                        reconciliationLabel(invLine.reconciliationStatus, invLine.quantityDifference)
                      }}
                    </BaseBadge>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Sugerencias de cruce por similitud de nombre -->
        <div
          v-if="unmatchedLinesWithSuggestions.length > 0"
          data-testid="invoice-match-suggestions"
          class="space-y-3 rounded-lg border border-sky-200 bg-sky-50/50 p-3"
        >
          <div>
            <p class="text-xs font-semibold text-sky-950">
              Sugerencias de cruce por similitud de nombre
            </p>
            <p class="text-[11px] text-sky-800">
              Confirma el vínculo en 1 clic para precargar costo e IVA y guardar el
              <strong>Mapeo de SKU de Proveedor</strong> para futuras recepciones.
            </p>
          </div>

          <div
            v-for="entry in unmatchedLinesWithSuggestions"
            :key="entry.line.id"
            :data-testid="`invoice-suggestions-for-${entry.line.id}`"
            class="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span class="font-mono font-semibold text-slate-900">{{ entry.line.barcode }}</span>
                <span class="ml-2 font-semibold text-slate-800">
                  {{
                    entry.line.draftName ||
                    entry.line.alegraSnapshot?.name ||
                    entry.line.webSuggestion?.title ||
                    'Borrador de Producto'
                  }}
                </span>
              </div>
              <label class="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-700">
                <input
                  type="checkbox"
                  :checked="getRememberMapping(entry.line.id)"
                  :disabled="isSessionReadonly"
                  class="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                  @change="
                    setRememberMapping(entry.line.id, ($event.target as HTMLInputElement).checked)
                  "
                />
                <span>Memorizar Mapeo de SKU de Proveedor</span>
              </label>
            </div>

            <div class="space-y-1.5">
              <div
                v-for="candidate in entry.candidates.slice(0, 3)"
                :key="candidate.invoiceLineId"
                class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-2"
              >
                <div class="space-y-0.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-medium text-slate-900">{{ candidate.description }}</span>
                    <BaseBadge tone="info">
                      {{ Math.round(candidate.similarityScore * 100) }}% similitud
                    </BaseBadge>
                  </div>
                  <p class="text-[11px] text-slate-600">
                    <span v-if="candidate.supplierSku" class="font-mono">
                      SKU: {{ candidate.supplierSku }} ·
                    </span>
                    Cant: {{ candidate.invoicedQuantity }} · Costo:
                    {{ formatCop(candidate.unitCost) }} · IVA {{ candidate.taxPercent }}%
                  </p>
                </div>

                <BaseButton
                  :data-testid="`confirm-invoice-match-btn-${entry.line.id}-${candidate.invoiceLineId}`"
                  variant="primary"
                  size="sm"
                  :loading="matchingInvoiceLineId === candidate.invoiceLineId"
                  :disabled="isSessionReadonly"
                  @click="onConfirmCandidate(entry.line.id, candidate)"
                >
                  {{
                    candidate.supplierSku && getRememberMapping(entry.line.id)
                      ? 'Confirmar cruce y memorizar SKU'
                      : 'Confirmar cruce'
                  }}
                </BaseButton>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </BaseCard>
</template>
