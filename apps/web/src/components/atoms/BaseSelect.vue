<script setup lang="ts">
export interface BaseSelectOption {
  value: string
  label: string
}

export interface BaseSelectProps {
  modelValue: string
  options: readonly BaseSelectOption[]
  id?: string
  label?: string
  placeholder?: string
  hint?: string
  disabled?: boolean
  error?: string
  testId?: string
}

withDefaults(defineProps<BaseSelectProps>(), {
  placeholder: 'Sin asignar',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

function onChange(event: Event) {
  const target = event.target as HTMLSelectElement
  emit('update:modelValue', target.value)
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <label v-if="label" :for="id" class="text-sm font-medium text-slate-700">
      {{ label }}
    </label>
    <select
      :id="id"
      :data-testid="testId"
      :value="modelValue"
      :disabled="disabled"
      class="w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 transition-colors focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
      :class="error ? 'border-rose-400' : 'border-slate-300'"
      @change="onChange"
    >
      <option value="">{{ placeholder }}</option>
      <option v-for="option in options" :key="option.value" :value="option.value">
        {{ option.label }}
      </option>
    </select>
    <p v-if="hint && !error" class="text-xs text-slate-500">
      {{ hint }}
    </p>
    <p v-if="error" class="text-xs text-rose-600">
      {{ error }}
    </p>
  </div>
</template>
