<script setup lang="ts">
import { computed } from 'vue'

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info'

export interface BaseBadgeProps {
  tone?: BadgeTone
}

const props = withDefaults(defineProps<BaseBadgeProps>(), {
  tone: 'neutral',
})

const toneClasses = computed(() => {
  switch (props.tone) {
    case 'success':
      return 'bg-emerald-50 text-emerald-800 ring-emerald-600/20'
    case 'warning':
      return 'bg-amber-50 text-amber-800 ring-amber-600/20'
    case 'danger':
      return 'bg-rose-50 text-rose-800 ring-rose-600/20'
    case 'info':
      return 'bg-teal-50 text-teal-800 ring-teal-600/20'
    case 'neutral':
      return 'bg-slate-100 text-slate-700 ring-slate-500/20'
  }
})
</script>

<template>
  <span
    class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset"
    :class="toneClasses"
  >
    <slot />
  </span>
</template>
