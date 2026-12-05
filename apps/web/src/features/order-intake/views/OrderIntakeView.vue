<script setup lang="ts">
import FinalReviewPanel from '../components/FinalReviewPanel.vue'
import IntakeLineDetailPanel from '../components/IntakeLineDetailPanel.vue'
import IntakeLinesList from '../components/IntakeLinesList.vue'
import IntakeScanBar from '../components/IntakeScanBar.vue'
import IntakeSessionBar from '../components/IntakeSessionBar.vue'
import { useOrderIntake } from '../composables/useOrderIntake'
import { provideOrderIntakeContext } from '../context/orderIntakeContext'

const orderIntake = useOrderIntake()
provideOrderIntakeContext(orderIntake)

const { activeSession, activeView } = orderIntake
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-5">
    <IntakeSessionBar />

    <template v-if="activeSession">
      <FinalReviewPanel v-if="activeView === 'final_review'" />

      <template v-else>
        <IntakeScanBar />

        <div
          v-if="activeSession.mode === 'assisted'"
          class="grid gap-5 lg:grid-cols-12 lg:items-start"
        >
          <div class="lg:col-span-7">
            <IntakeLinesList />
          </div>
          <div class="lg:col-span-5">
            <IntakeLineDetailPanel />
          </div>
        </div>

        <IntakeLinesList v-else />
      </template>
    </template>
  </div>
</template>
