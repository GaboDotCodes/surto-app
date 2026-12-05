<template>
  <div class="flex min-h-screen bg-slate-50 text-slate-900">
    <div class="shrink-0">
      <slot name="sidebar" />
    </div>
    <div class="flex min-w-0 flex-1 flex-col">
      <header
        v-if="$slots.header"
        class="border-b border-slate-200 bg-white px-6 py-4"
      >
        <slot name="header" />
      </header>
      <main class="flex-1 p-6">
        <slot />
      </main>
    </div>
  </div>
</template>
