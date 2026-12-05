<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { AddonMetadata } from '@surto/shared'

export interface AddonNavItemProps {
  addon: AddonMetadata
  active: boolean
}

defineProps<AddonNavItemProps>()
</script>

<template>
  <RouterLink
    :to="addon.route"
    class="group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors"
    :class="
      active
        ? 'bg-teal-50 text-teal-900 ring-1 ring-inset ring-teal-600/20'
        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
    "
  >
    <span
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-bold"
      :class="
        active
          ? 'bg-teal-700 text-white'
          : 'bg-slate-100 text-slate-600 group-hover:bg-slate-200'
      "
      aria-hidden="true"
    >
      <svg
        v-if="addon.icon === 'barcode'"
        class="h-4 w-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      >
        <path d="M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14" />
      </svg>
      <svg
        v-else
        class="h-4 w-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      >
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        />
      </svg>
    </span>
    <span class="truncate">{{ addon.name }}</span>
  </RouterLink>
</template>
