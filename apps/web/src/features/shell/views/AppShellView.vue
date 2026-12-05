<script setup lang="ts">
import { RouterView } from 'vue-router'
import BaseBadge from '@/components/atoms/BaseBadge.vue'
import AddonSidebar from '@/components/organisms/AddonSidebar.vue'
import AppShellTemplate from '@/components/templates/AppShellTemplate.vue'
import { useAppShell } from '../composables/useAppShell'
import { provideAppShellContext } from '../context/appShellContext'

const shell = useAppShell()
provideAppShellContext(shell)
</script>

<template>
  <AppShellTemplate>
    <template #sidebar>
      <AddonSidebar />
    </template>

    <template #header>
      <div class="flex items-center justify-between gap-4">
        <div>
          <h1 class="text-lg font-semibold text-slate-900">
            {{ shell.activeModule.value?.name ?? 'Surto' }}
          </h1>
          <p v-if="shell.activeModule.value?.description" class="text-sm text-slate-500">
            {{ shell.activeModule.value.description }}
          </p>
        </div>
        <BaseBadge :tone="shell.health.value.tone">
          {{ shell.health.value.label }}
        </BaseBadge>
      </div>
    </template>

    <RouterView />
  </AppShellTemplate>
</template>
