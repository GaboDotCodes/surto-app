<script setup lang="ts">
import type { IntakeLine } from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import { formatCopOrNull, resolveAlegraDisplayPrice } from '@/utils/formatters'
import { useOrderIntakeContext } from '../context/orderIntakeContext'
import IntakeLineLookupBadges from './IntakeLineLookupBadges.vue'

const {
  activeSession,
  isSessionReadonly,
  selectedLineId,
  retryingLineId,
  enrichingLineId,
  defaultPriceListId,
  selectLine,
  incrementLineQuantity,
  decrementLineQuantity,
  updateLineQuantity,
  retryLineLookup,
  triggerLineEnrich,
  deleteLine,
} = useOrderIntakeContext()

function getLineDisplayName(line: IntakeLine): string {
  if (line.draftName) return line.draftName
  if (line.alegraSnapshot?.name) return line.alegraSnapshot.name
  if (line.alegraLookupStatus === 'pending') return 'Consultando en Alegra…'
  return 'Borrador de Producto sin nombre'
}

function getPrimaryAlegraPrice(line: IntakeLine): number | null {
  return resolveAlegraDisplayPrice(line.alegraSnapshot, defaultPriceListId.value)
}

function minAllowedQuantity(line: IntakeLine): number {
  return Math.max(1, line.syncedQuantity)
}

async function onDirectQuantityChange(line: IntakeLine, event: Event) {
  const input = event.target as HTMLInputElement
  const parsed = Number.parseInt(input.value, 10)
  if (Number.isNaN(parsed)) {
    input.value = String(line.scannedQuantity)
    return
  }

  await updateLineQuantity(line, parsed)

  if (parsed < minAllowedQuantity(line)) {
    input.value = String(line.scannedQuantity)
  }
}
</script>

<template>
  <BaseCard
    v-if="activeSession"
    :title="
      activeSession.mode === 'auto'
        ? 'Líneas de Ingreso — Modo Auto'
        : 'Líneas de Ingreso — Modo Asistido'
    "
    :subtitle="
      activeSession.mode === 'auto'
        ? 'Vista compacta optimizada para ráfagas de escaneo continuo.'
        : 'Selecciona cualquier Línea de Ingreso para editar su Borrador de Producto sin frenar el escaneo.'
    "
  >
    <div
      v-if="activeSession.lines.length === 0"
      class="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500"
    >
      Escanea el primer producto con la pistola o ingrésalo en la barra superior para crear la
      primera <strong>Línea de Ingreso</strong>.
    </div>

    <!-- Modo Auto: compact high-speed table -->
    <div
      v-else-if="activeSession.mode === 'auto'"
      data-testid="auto-mode-compact-list"
      class="overflow-x-auto"
    >
      <table class="min-w-full divide-y divide-slate-200 text-sm">
        <thead>
          <tr class="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th class="py-2 pr-3">Código</th>
            <th class="py-2 pr-3">Producto</th>
            <th class="py-2 pr-3">Origen</th>
            <th class="py-2 pr-3">Cantidad</th>
            <th class="py-2 text-right">Acciones</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr
            v-for="line in activeSession.lines"
            :key="line.id"
            :data-testid="`intake-line-row-${line.id}`"
            class="hover:bg-slate-50"
          >
            <td class="py-2 pr-3 font-mono text-xs font-semibold text-slate-900">
              {{ line.barcode }}
            </td>
            <td class="py-2 pr-3 text-slate-700">
              <div class="font-medium text-slate-900">
                {{ getLineDisplayName(line) }}
              </div>
              <div
                v-if="line.packagingRule && line.packScanCount > 0"
                class="mt-0.5 text-xs font-medium text-teal-800"
              >
                Empaque Contenedor: {{ line.packScanCount }} × {{ line.packagingRule.unitsPerPack }}
                = {{ line.scannedQuantity }} uds.
              </div>
              <div
                v-if="line.alegraSnapshot"
                class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500"
              >
                <span v-if="formatCopOrNull(getPrimaryAlegraPrice(line))">
                  Precio: {{ formatCopOrNull(getPrimaryAlegraPrice(line)) }}
                </span>
                <span v-if="formatCopOrNull(line.alegraSnapshot.unitCost)">
                  Costo: {{ formatCopOrNull(line.alegraSnapshot.unitCost) }}
                </span>
                <span
                  v-if="formatCopOrNull(line.webSuggestion?.averagePriceCop)"
                  class="text-sky-700"
                >
                  Mercado: {{ formatCopOrNull(line.webSuggestion?.averagePriceCop) }}
                </span>
              </div>
              <div
                v-else-if="formatCopOrNull(line.webSuggestion?.averagePriceCop)"
                class="mt-0.5 text-xs text-sky-700"
              >
                Mercado: {{ formatCopOrNull(line.webSuggestion?.averagePriceCop) }}
              </div>
              <p
                v-else-if="line.alegraLookupStatus === 'error' && line.alegraLookupError"
                class="mt-0.5 text-xs text-rose-700"
              >
                {{ line.alegraLookupError }}
              </p>
            </td>
            <td class="py-2 pr-3">
              <div class="flex flex-wrap items-center gap-1.5">
                <IntakeLineLookupBadges
                  :line="line"
                  :readonly="isSessionReadonly"
                  :retrying="retryingLineId === line.id"
                  @retry="retryLineLookup(line)"
                />
                <BaseBadge v-if="line.syncedQuantity > 0" tone="warning">
                  {{ line.syncedQuantity }} sinc.
                </BaseBadge>
              </div>
            </td>
            <td class="py-2 pr-3">
              <div class="inline-flex items-center gap-1">
                <BaseButton
                  :data-testid="`qty-dec-${line.id}`"
                  variant="secondary"
                  size="sm"
                  :disabled="isSessionReadonly || line.scannedQuantity <= minAllowedQuantity(line)"
                  @click="decrementLineQuantity(line)"
                >
                  -
                </BaseButton>
                <input
                  :data-testid="`qty-input-${line.id}`"
                  type="number"
                  :min="minAllowedQuantity(line)"
                  :value="line.scannedQuantity"
                  :disabled="isSessionReadonly"
                  class="w-16 rounded-md border border-slate-300 px-2 py-1 text-center text-xs font-semibold text-slate-900 disabled:bg-slate-100"
                  @change="onDirectQuantityChange(line, $event)"
                />
                <BaseButton
                  :data-testid="`qty-inc-${line.id}`"
                  variant="secondary"
                  size="sm"
                  :disabled="isSessionReadonly"
                  @click="incrementLineQuantity(line)"
                >
                  +
                </BaseButton>
              </div>
            </td>
            <td class="py-2 text-right">
              <div class="inline-flex items-center gap-1">
                <BaseButton
                  v-if="line.origin === 'alegra_existing' && line.webEnrichStatus === 'idle'"
                  :data-testid="`list-verify-web-${line.id}`"
                  variant="secondary"
                  size="sm"
                  :loading="enrichingLineId === line.id"
                  :disabled="isSessionReadonly"
                  @click="triggerLineEnrich(line.id)"
                >
                  Verificar web
                </BaseButton>
                <BaseButton
                  :data-testid="`delete-line-${line.id}`"
                  variant="ghost"
                  size="sm"
                  :disabled="isSessionReadonly || line.syncedQuantity > 0"
                  @click="deleteLine(line)"
                >
                  Eliminar
                </BaseButton>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Modo Asistido: selectable rows paired with editable detail panel -->
    <ul v-else data-testid="assisted-mode-list" class="divide-y divide-slate-100">
      <li
        v-for="line in activeSession.lines"
        :key="line.id"
        :data-testid="`intake-line-row-${line.id}`"
        class="flex flex-wrap items-center justify-between gap-3 rounded-lg px-3 py-3 transition-colors"
        :class="
          selectedLineId === line.id
            ? 'bg-teal-50/70 ring-1 ring-inset ring-teal-600/20'
            : 'hover:bg-slate-50'
        "
        @click="selectLine(line.id)"
      >
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-mono text-xs font-semibold text-slate-900">{{ line.barcode }}</span>
            <IntakeLineLookupBadges
              :line="line"
              :readonly="isSessionReadonly"
              :retrying="retryingLineId === line.id"
              @retry="retryLineLookup(line)"
            />
            <BaseBadge v-if="line.syncedQuantity > 0" tone="warning">
              {{ line.syncedQuantity }} sincronizadas
            </BaseBadge>
          </div>
          <p class="mt-1 truncate text-sm font-medium text-slate-800">
            {{ getLineDisplayName(line) }}
          </p>
          <p
            v-if="line.packagingRule && line.packScanCount > 0"
            class="mt-0.5 text-xs font-medium text-teal-800"
          >
            Empaque Contenedor: {{ line.packScanCount }} × {{ line.packagingRule.unitsPerPack }} =
            {{ line.scannedQuantity }} uds.
          </p>
          <p v-if="line.draftPresentation" class="text-xs text-slate-500">
            {{ line.draftPresentation }}
          </p>
          <p
            v-if="line.alegraSnapshot"
            class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500"
          >
            <span v-if="formatCopOrNull(getPrimaryAlegraPrice(line))">
              Precio Alegra: {{ formatCopOrNull(getPrimaryAlegraPrice(line)) }}
            </span>
            <span v-if="formatCopOrNull(line.alegraSnapshot.unitCost)">
              Costo unit.: {{ formatCopOrNull(line.alegraSnapshot.unitCost) }}
            </span>
            <span
              v-if="formatCopOrNull(line.webSuggestion?.averagePriceCop)"
              class="text-sky-700"
            >
              Mercado: {{ formatCopOrNull(line.webSuggestion?.averagePriceCop) }}
            </span>
          </p>
          <p
            v-else-if="formatCopOrNull(line.webSuggestion?.averagePriceCop)"
            class="mt-0.5 text-xs text-sky-700"
          >
            Mercado sugerido: {{ formatCopOrNull(line.webSuggestion?.averagePriceCop) }}
          </p>
          <p
            v-else-if="line.alegraLookupStatus === 'error' && line.alegraLookupError"
            class="mt-0.5 text-xs text-rose-700"
          >
            {{ line.alegraLookupError }}
          </p>
        </div>

        <div class="flex items-center gap-2" @click.stop>
          <div class="inline-flex items-center gap-1">
            <BaseButton
              :data-testid="`qty-dec-${line.id}`"
              variant="secondary"
              size="sm"
              :disabled="isSessionReadonly || line.scannedQuantity <= minAllowedQuantity(line)"
              @click="decrementLineQuantity(line)"
            >
              -
            </BaseButton>
            <input
              :data-testid="`qty-input-${line.id}`"
              type="number"
              :min="minAllowedQuantity(line)"
              :value="line.scannedQuantity"
              :disabled="isSessionReadonly"
              class="w-16 rounded-md border border-slate-300 px-2 py-1 text-center text-xs font-semibold text-slate-900 disabled:bg-slate-100"
              @change="onDirectQuantityChange(line, $event)"
            />
            <BaseButton
              :data-testid="`qty-inc-${line.id}`"
              variant="secondary"
              size="sm"
              :disabled="isSessionReadonly"
              @click="incrementLineQuantity(line)"
            >
              +
            </BaseButton>
          </div>

          <BaseButton
            :data-testid="`delete-line-${line.id}`"
            variant="ghost"
            size="sm"
            :disabled="isSessionReadonly || line.syncedQuantity > 0"
            @click="deleteLine(line)"
          >
            Eliminar
          </BaseButton>
        </div>
      </li>
    </ul>
  </BaseCard>
</template>
