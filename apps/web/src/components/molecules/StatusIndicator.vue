<script setup lang="ts">
import { computed } from 'vue'

export type StatusIndicatorTone =
  | 'healthy'
  | 'degraded'
  | 'offline'
  | 'checking'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral'

export interface StatusIndicatorProps {
  tone: StatusIndicatorTone
  label: string
  detail?: string
}

const props = defineProps<StatusIndicatorProps>()

const dotClass = computed(() => {
  switch (props.tone) {
    case 'healthy':
    case 'success':
      return 'bg-emerald-500 ring-emerald-500/25'
    case 'degraded':
    case 'warning':
      return 'bg-amber-500 ring-amber-500/25'
    case 'offline':
    case 'danger':
      return 'bg-rose-500 ring-rose-500/25'
    case 'checking':
    case 'neutral':
      return 'bg-slate-400 ring-slate-400/25 animate-pulse'
  }
})
</script>

<template>
  <div class="flex items-start gap-2.5">
    <span
      class="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full ring-4"
      :class="dotClass"
      aria-hidden="true"
    />
    <div class="min-w-0">
      <p class="text-xs font-semibold text-slate-900 leading-tight">
        {{ label }}
      </p>
      <p v-if="detail" class="mt-0.5 text-[11px] text-slate-500 leading-snug">
        {{ detail }}
      </p>
    </div>
  </div>
</template>
