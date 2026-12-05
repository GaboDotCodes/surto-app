export const settingsKeys = {
  all: ['settings'] as const,
  alegraStatus: () => [...settingsKeys.all, 'alegra-status'] as const,
  alegraCatalogs: () => [...settingsKeys.all, 'alegra-catalogs'] as const,
  defaults: () => [...settingsKeys.all, 'defaults'] as const,
}
