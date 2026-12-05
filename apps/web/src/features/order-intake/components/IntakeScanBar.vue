<script setup lang="ts">
import { ref } from 'vue'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import { useOrderIntakeContext } from '../context/orderIntakeContext'

const {
  activeSession,
  isSessionReadonly,
  pendingScanCount,
  lastScanFeedback,
  errorMessage,
  isAudioMuted,
  sseConnectionStatus,
  isUpdatingSession,
  supplierInvoice,
  pendingReviewCount,
  toggleAudioMute,
  toggleEnrichExisting,
  setMode,
  submitScan,
  openFinalReview,
  dismissError,
} = useOrderIntakeContext()

const manualBarcode = ref('')

function onManualSubmit() {
  const code = manualBarcode.value.trim()
  if (!code) return
  manualBarcode.value = ''
  submitScan(code)
}
</script>

<template>
  <BaseCard v-if="activeSession">
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <div
            class="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5"
            role="group"
            aria-label="Modo de operación"
          >
            <button
              data-testid="mode-assisted-btn"
              type="button"
              :disabled="isUpdatingSession"
              class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="
                activeSession.mode === 'assisted'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              "
              @click="setMode('assisted')"
            >
              Modo Asistido
            </button>
            <button
              data-testid="mode-auto-btn"
              type="button"
              :disabled="isUpdatingSession"
              class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="
                activeSession.mode === 'auto'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              "
              @click="setMode('auto')"
            >
              Modo Auto
            </button>
          </div>

          <BaseButton
            data-testid="audio-mute-btn"
            variant="secondary"
            size="sm"
            @click="toggleAudioMute"
          >
            {{ isAudioMuted ? 'Audio silenciado' : 'Audio activo' }}
          </BaseButton>

          <label
            class="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
            :class="{ 'cursor-not-allowed opacity-60': isSessionReadonly || isUpdatingSession }"
          >
            <input
              data-testid="toggle-enrich-existing"
              type="checkbox"
              :checked="activeSession.enrichExistingEnabled"
              :disabled="isSessionReadonly || isUpdatingSession"
              class="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
              @change="toggleEnrichExisting"
            />
            <span>Verificar existentes en internet</span>
          </label>

          <BaseButton
            data-testid="open-final-review-btn"
            variant="primary"
            size="sm"
            @click="openFinalReview"
          >
            Revisión Final ({{ pendingReviewCount }})
          </BaseButton>

          <BaseButton
            data-testid="scan-bar-invoice-trigger-btn"
            :variant="supplierInvoice ? 'secondary' : 'ghost'"
            size="sm"
            @click="openFinalReview"
          >
            <template v-if="supplierInvoice">
              Factura: {{ supplierInvoice.invoiceNumber || supplierInvoice.fileName }}
              <span v-if="supplierInvoice.reconciliation.hasDiscrepancies" class="ml-1 text-amber-700">
                ({{ supplierInvoice.reconciliation.discrepancyCount }} alerta(s))
              </span>
            </template>
            <template v-else>
              Adjuntar Factura de Proveedor
            </template>
          </BaseButton>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <BaseBadge
            v-if="sseConnectionStatus === 'connected'"
            data-testid="sse-status-badge"
            tone="success"
          >
            En vivo
          </BaseBadge>
          <BaseBadge
            v-else-if="sseConnectionStatus === 'reconnecting' || sseConnectionStatus === 'connecting'"
            data-testid="sse-status-badge"
            tone="warning"
          >
            {{ sseConnectionStatus === 'reconnecting' ? 'Reconectando...' : 'Conectando...' }}
          </BaseBadge>
          <BaseBadge :tone="isSessionReadonly ? 'neutral' : 'info'">
            {{
              isSessionReadonly
                ? 'Captura pausada (sesión finalizada)'
                : 'Pistola lista · Captura global activa'
            }}
          </BaseBadge>
          <BaseBadge v-if="pendingScanCount > 0" tone="warning">
            Cola de escaneo: {{ pendingScanCount }}
          </BaseBadge>
          <span class="font-medium text-slate-600">
            {{ activeSession.lineCount }} líneas · {{ activeSession.totalUnits }} unidades
          </span>
        </div>
      </div>

      <form class="flex flex-col gap-2 sm:flex-row" @submit.prevent="onManualSubmit">
        <input
          v-model="manualBarcode"
          data-testid="manual-barcode-input"
          type="text"
          :disabled="isSessionReadonly"
          placeholder="Escanea con pistola en cualquier momento o digita un código de barras y presiona Enter"
          class="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
        />
        <BaseButton
          data-testid="manual-scan-submit-btn"
          type="submit"
          variant="primary"
          :disabled="isSessionReadonly"
        >
          Registrar código
        </BaseButton>
      </form>

      <div
        v-if="lastScanFeedback"
        data-testid="scan-feedback-banner"
        class="rounded-lg border px-3 py-2 text-xs font-medium"
        :class="{
          'border-emerald-200 bg-emerald-50 text-emerald-900': lastScanFeedback.type === 'new',
          'border-teal-200 bg-teal-50 text-teal-900': lastScanFeedback.type === 'repeat',
          'border-rose-200 bg-rose-50 text-rose-900': lastScanFeedback.type === 'error',
        }"
      >
        {{ lastScanFeedback.message }}
      </div>

      <div
        v-if="errorMessage && errorMessage !== lastScanFeedback?.message"
        data-testid="order-intake-error-banner"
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
</template>
