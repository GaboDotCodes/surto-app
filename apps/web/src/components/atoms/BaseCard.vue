<script setup lang="ts">
export interface BaseCardProps {
  title?: string
  subtitle?: string
}

defineProps<BaseCardProps>()
</script>

<template>
  <section class="rounded-xl border border-slate-200 bg-white shadow-2xs">
    <header
      v-if="title || subtitle || $slots.header"
      class="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4"
    >
      <div>
        <h2 v-if="title" class="text-base font-semibold text-slate-900">
          {{ title }}
        </h2>
        <p v-if="subtitle" class="mt-0.5 text-sm text-slate-500">
          {{ subtitle }}
        </p>
      </div>
      <div v-if="$slots.header" class="shrink-0">
        <slot name="header" />
      </div>
    </header>
    <div class="p-5">
      <slot />
    </div>
  </section>
</template>
