<script setup lang="ts">
import BaseButton from '@/components/atoms/BaseButton.vue'
import AddonNavItem from '@/components/molecules/AddonNavItem.vue'
import StatusIndicator from '@/components/molecules/StatusIndicator.vue'
import { useAppShellContext } from '@/features/shell/context/appShellContext'

const { addons, systemModules, activeModule, health, refreshHealth } = useAppShellContext()
</script>

<template>
  <aside class="flex h-full w-72 flex-col border-r border-slate-200 bg-white">
    <div class="border-b border-slate-200 px-5 py-5">
      <div class="flex items-center gap-3">
        <div
          class="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-lg font-bold text-white shadow-xs"
          aria-hidden="true"
        >
          S
        </div>
        <div class="min-w-0">
          <p class="text-base font-bold tracking-tight text-slate-900">Surto</p>
          <p class="truncate text-xs text-slate-500">Droguería y Papelería San Miguel</p>
        </div>
      </div>
    </div>

    <nav class="flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Módulos de Surto">
      <div>
        <p class="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Addons Operativos
        </p>
        <div class="mt-2 space-y-1">
          <AddonNavItem
            v-for="addon in addons"
            :key="addon.id"
            :addon="addon"
            :active="activeModule?.id === addon.id"
          />
        </div>
      </div>

      <div>
        <p class="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Sistema
        </p>
        <div class="mt-2 space-y-1">
          <AddonNavItem
            v-for="module in systemModules"
            :key="module.id"
            :addon="module"
            :active="activeModule?.id === module.id"
          />
        </div>
      </div>
    </nav>

    <div class="border-t border-slate-200 bg-slate-50/70 p-4">
      <div class="rounded-lg border border-slate-200 bg-white p-3">
        <StatusIndicator
          :tone="health.tone"
          :label="health.label"
          :detail="health.detail"
        />
        <div class="mt-3 flex justify-end">
          <BaseButton
            data-testid="refresh-health-button"
            variant="ghost"
            size="sm"
            :loading="health.isFetching"
            @click="refreshHealth"
          >
            Verificar estado
          </BaseButton>
        </div>
      </div>
    </div>
  </aside>
</template>
