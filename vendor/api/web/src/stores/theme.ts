import { computed, ref, watch } from 'vue'

export type ThemeMode = 'dark' | 'light'

const STORAGE_KEY = 'huzfapi-theme'

function loadTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

const mode = ref<ThemeMode>(loadTheme())
const isDark = computed(() => mode.value === 'dark')
const themeListeners = new Set<() => void>()

watch(mode, (value) => {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = value
    document.documentElement.classList.toggle('dark', value === 'dark')
    document.documentElement.style.colorScheme = value
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', value === 'dark' ? '#11121c' : '#f3f2f8')
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // The in-memory theme remains usable when browser storage is unavailable.
  }
  for (const listener of themeListeners) listener()
}, { immediate: true })

export const themeStore = {
  mode,
  isDark,
  onChange(listener: () => void) {
    themeListeners.add(listener)
    return () => themeListeners.delete(listener)
  },
  set(value: ThemeMode) { mode.value = value },
  toggle() { mode.value = mode.value === 'dark' ? 'light' : 'dark' },
}
