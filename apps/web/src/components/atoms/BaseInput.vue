<script setup lang="ts">
export interface BaseInputProps {
  modelValue: string
  id?: string
  label?: string
  placeholder?: string
  type?: string
  disabled?: boolean
  error?: string
}

withDefaults(defineProps<BaseInputProps>(), {
  type: 'text',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <label v-if="label" :for="id" class="text-sm font-medium text-slate-700">
      {{ label }}
    </label>
    <input
      :id="id"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      class="w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
      :class="error ? 'border-rose-400' : 'border-slate-300'"
      @input="onInput"
    />
    <p v-if="error" class="text-xs text-rose-600">
      {{ error }}
    </p>
  </div>
</template>
