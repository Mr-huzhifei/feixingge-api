// Chart colors, text ink, and chrome are read by role from one theme palette.
// Series slots are fixed per entity: they never cycle or depend on rank.
// The two active categorical slots pass the bundled validator in both modes.
import { themeStore } from '@/stores/theme'

const palette = {
  dark: {
    series: ['#9e87ed', '#e76624'],
    ink: { primary: '#f1f0f8', secondary: '#b7b5ca', muted: '#9091aa', grid: '#303147', axis: '#50516a', surface: '#191a29' },
    tooltip: { backgroundColor: 'rgba(25,26,41,0.98)', borderColor: '#41435b', shadow: '0 10px 28px rgba(0,0,0,0.38)' },
  },
  light: {
    series: ['#6a4ce2', '#d45f25'],
    ink: { primary: '#242233', secondary: '#514e63', muted: '#777386', grid: '#e4e1ed', axis: '#d0cbdc', surface: '#ffffff' },
    tooltip: { backgroundColor: 'rgba(255,255,255,0.98)', borderColor: '#e4e1ed', shadow: '0 10px 28px rgba(24,20,44,0.14)' },
  },
} as const

const selectedPalette = () => palette[themeStore.mode.value]

/** Fixed categorical color slots; never generate or cycle a fifth slot. */
export const SERIES = new Proxy([] as string[], {
  get(_target, key) {
    if (key === 'length') return selectedPalette().series.length
    if (typeof key === 'string' && /^\d+$/.test(key)) return selectedPalette().series[Number(key)]
    return Reflect.get(selectedPalette().series, key)
  },
}) as readonly string[]

/** Chart ink and surface values update together when the viewer changes theme. */
export const INK = new Proxy({} as {
  readonly primary: string
  readonly secondary: string
  readonly muted: string
  readonly grid: string
  readonly axis: string
  readonly surface: string
}, { get: (_target, key: keyof typeof palette.dark.ink) => selectedPalette().ink[key] })

/** 数值紧凑格式：1.2M / 34K / 567 */
export function compactNum(v: number): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `${(v / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`
  return String(Math.round(v))
}

/** 千分位，用于 tooltip 里的精确值 */
export function exactNum(v: number): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/**
 * 坐标轴统一样式。
 * 网格线一律细实线（虚线会被读成「阈值/预测」，而它只是网格）。
 */
export function axisStyle(opts: { showGrid?: boolean; formatter?: (v: number) => string } = {}) {
  const { showGrid = true, formatter } = opts
  return {
    axisLine: { show: true, lineStyle: { color: INK.axis } },
    axisTick: { show: false },
    axisLabel: {
      color: INK.muted,
      fontSize: 11,
      ...(formatter ? { formatter } : {}),
    },
    splitLine: {
      show: showGrid,
      lineStyle: { color: INK.grid, type: 'solid' as const, width: 1 },
    },
  }
}

/** Tooltip shell follows the chart surface, text, and border tokens. */
export const TOOLTIP_BASE = {
  get backgroundColor() { return selectedPalette().tooltip.backgroundColor },
  get borderColor() { return selectedPalette().tooltip.borderColor },
  borderWidth: 1,
  padding: [8, 12] as [number, number],
  get textStyle() { return { color: INK.primary, fontSize: 12 } },
  get extraCssText() { return `border-radius:10px;box-shadow:${selectedPalette().tooltip.shadow};` },
}

/** 柱状图：细柱、数据端 4px 圆角、基线端方角 */
export function barSeries(opts: {
  name?: string
  data: number[]
  color: string
  maxWidth?: number
}) {
  const { name, data, color, maxWidth = 22 } = opts
  return {
    ...(name ? { name } : {}),
    type: 'bar' as const,
    data,
    barMaxWidth: maxWidth,
    itemStyle: {
      color,
      borderRadius: [4, 4, 0, 0] as [number, number, number, number],
    },
  }
}

/** 折线图：2px 线宽、圆角接头、不在每个点画标记 */
export function lineSeries(opts: {
  name: string
  data: number[]
  color: string
  area?: boolean
  yAxisIndex?: number
}) {
  const { name, data, color, area = false, yAxisIndex = 0 } = opts
  return {
    name,
    type: 'line' as const,
    data,
    yAxisIndex,
    smooth: true,
    symbol: 'circle',
    symbolSize: 8,
    showSymbol: false,
    lineStyle: { color, width: 2, cap: 'round' as const, join: 'round' as const },
    itemStyle: { color, borderColor: INK.surface, borderWidth: 2 },
    ...(area
      ? {
          areaStyle: {
            color: {
              type: 'linear' as const,
              x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [
                { offset: 0, color: `${color}33` },
                { offset: 1, color: `${color}00` },
              ],
            },
          },
        }
      : {}),
  }
}
