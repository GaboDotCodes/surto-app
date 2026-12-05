<script setup lang="ts">
import { ref } from 'vue'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import BaseButton from '@/components/atoms/BaseButton.vue'
import BaseCard from '@/components/atoms/BaseCard.vue'
import { useOrderIntakeContext } from '../context/orderIntakeContext'

const {
  sessions,
  isLoadingSessions,
  activeSession,
  isSessionReadonly,
  isCreatingSession,
  isUpdatingSession,
  createSession,
  selectSession,
  toggleFinalizeSession,
} = useOrderIntakeContext()

const newSessionLabel = ref('')

async function onCreateSession() {
  const label = newSessionLabel.value.trim()
  await createSession(label || undefined)
  newSessionLabel.value = ''
}
</script>

<template>
  <BaseCard
    title="Carga Rápida de Pedidos"
    subtitle="Gestiona tus Sesiones de Ingreso locales y escanea sin bloqueos de red."
  >
    <template #header>
      <div v-if="activeSession" class="flex items-center gap-2">
        <BaseBadge :tone="isSessionReadonly ? 'neutral' : 'success'">
          {{ isSessionReadonly ? 'Finalizada (solo lectura)' : 'Abierta' }}
        </BaseBadge>
        <BaseButton
          data-testid="toggle-finalize-session-btn"
          variant="secondary"
          size="sm"
          :loading="isUpdatingSession"
          @click="toggleFinalizeSession"
        >
          {{ isSessionReadonly ? 'Reabrir sesión' : 'Finalizar sesión' }}
        </BaseButton>
      </div>
    </template>

    <div class="space-y-4">
      <form class="flex flex-col gap-2 sm:flex-row sm:items-end" @submit.prevent="onCreateSession">
        <div class="flex-1">
          <label
            for="new-session-label"
            class="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500"
          >
            Nueva Sesión de Ingreso (nombre opcional)
          </label>
          <input
            id="new-session-label"
            v-model="newSessionLabel"
            data-testid="new-session-label-input"
            type="text"
            placeholder="Ej. Pedido Copidrogas — Lunes"
            class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
        </div>
        <BaseButton
          data-testid="create-session-btn"
          type="submit"
          variant="primary"
          :loading="isCreatingSession"
        >
          Nueva Sesión de Ingreso
        </BaseButton>
      </form>

      <div v-if="isLoadingSessions" class="text-sm text-slate-500">
        Cargando historial de Sesiones de Ingreso…
      </div>

      <div v-else-if="sessions.length === 0" class="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">
        Aún no tienes ninguna <strong>Sesión de Ingreso</strong> guardada. Crea una para empezar a
        escanear códigos de barras.
      </div>

      <div v-else class="space-y-2">
        <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Historial de Sesiones de Ingreso ({{ sessions.length }})
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="session in sessions"
            :key="session.id"
            :data-testid="`select-session-${session.id}`"
            type="button"
            class="flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors"
            :class="
              activeSession?.id === session.id
                ? 'border-teal-600 bg-teal-50/80 text-teal-950 ring-1 ring-teal-600/30'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
            "
            @click="selectSession(session.id)"
          >
            <span class="font-semibold">
              {{ session.label || 'Sesión sin nombre' }}
            </span>
            <BaseBadge :tone="session.status === 'completed' ? 'neutral' : 'success'">
              {{ session.status === 'completed' ? 'Finalizada' : 'Abierta' }}
            </BaseBadge>
            <span class="text-slate-500">
              {{ session.lineCount }} refs · {{ session.totalUnits }} unidades
            </span>
          </button>
        </div>
      </div>
    </div>
  </BaseCard>
</template>
