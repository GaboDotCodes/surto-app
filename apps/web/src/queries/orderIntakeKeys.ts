export const orderIntakeKeys = {
  all: ['order-intake'] as const,
  sessions: () => [...orderIntakeKeys.all, 'sessions'] as const,
  session: (sessionId: string) => [...orderIntakeKeys.sessions(), sessionId] as const,
  packagingRules: () => [...orderIntakeKeys.all, 'packaging-rules'] as const,
}
