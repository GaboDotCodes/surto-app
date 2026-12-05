import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import AppShellView from '@/features/shell/views/AppShellView.vue'
import OrderIntakeView from '@/features/order-intake/views/OrderIntakeView.vue'
import SettingsPlaceholderView from '@/features/settings/views/SettingsPlaceholderView.vue'

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({
    history,
    routes: [
      {
        path: '/',
        component: AppShellView,
        redirect: '/addons/order-intake',
        children: [
          {
            path: 'addons/order-intake',
            name: 'order-intake',
            component: OrderIntakeView,
          },
          {
            path: 'settings',
            name: 'settings',
            component: SettingsPlaceholderView,
          },
        ],
      },
      {
        path: '/:pathMatch(.*)*',
        redirect: '/addons/order-intake',
      },
    ],
  })
}
