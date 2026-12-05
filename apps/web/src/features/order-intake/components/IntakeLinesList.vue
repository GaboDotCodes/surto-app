<script setup lang="ts">
import type { IntakeLine } from '@surto/shared'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import { useOrderIntakeContext } from '../context/orderIntakeContext'

const {
  activeSession,
  isSessionReadonly,
  selectedLineId,
  selectLine,
  incrementLineQuantity,
  decrementLineQuantity,
  updateLineQuantity,
  deleteLine,
} = useOrderIntakeContext()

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
              {{ line.draftName || 'Borrador de Producto sin nombre' }}
            </td>
            <td class="py-2 pr-3">
              <div class="flex flex-wrap items-center gap-1">
                <BaseBadge :tone="line.origin === 'alegra_existing' ? 'success' : 'info'">
                  {{ line.origin === 'alegra_existing' ? 'Producto de Alegra' : 'Borrador de Producto' }}
                </BaseBadge>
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
              <BaseButton
                :data-testid="`delete-line-${line.id}`"
                variant="ghost"
                size="sm"
                :disabled="isSessionReadonly || line.syncedQuantity > 0"
                @click="deleteLine(line)"
              >
                Eliminar
              </BaseButton>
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
            <BaseBadge :tone="line.origin === 'alegra_existing' ? 'success' : 'info'">
              {{ line.origin === 'alegra_existing' ? 'Producto de Alegra' : 'Borrador de Producto' }}
            </BaseBadge>
            <BaseBadge v-if="line.syncedQuantity > 0" tone="warning">
              {{ line.syncedQuantity }} sincronizadas
            </BaseBadge>
          </div>
          <p class="mt-1 truncate text-sm font-medium text-slate-800">
            {{ line.draftName || 'Borrador de Producto sin nombre' }}
          </p>
          <p v-if="line.draftPresentation" class="text-xs text-slate-500">
            {{ line.draftPresentation }}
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
