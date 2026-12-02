/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        slate: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step) => [
          step,
          `rgb(var(--tw-slate-${step}) / <alpha-value>)`,
        ])),
        red: Object.fromEntries([400, 600, 700].map((step) => [step, `rgb(var(--tw-red-${step}) / <alpha-value>)`])),
        orange: Object.fromEntries([400, 500, 700].map((step) => [step, `rgb(var(--tw-orange-${step}) / <alpha-value>)`])),
        amber: Object.fromEntries([500, 700].map((step) => [step, `rgb(var(--tw-amber-${step}) / <alpha-value>)`])),
        green: Object.fromEntries([500, 700].map((step) => [step, `rgb(var(--tw-green-${step}) / <alpha-value>)`])),
        emerald: Object.fromEntries([600, 700].map((step) => [step, `rgb(var(--tw-emerald-${step}) / <alpha-value>)`])),
        cyan: { 700: 'rgb(var(--tw-cyan-700) / <alpha-value>)' },
        blue: { 600: 'rgb(var(--tw-blue-600) / <alpha-value>)' },
        purple: { 500: 'rgb(var(--tw-purple-500) / <alpha-value>)' },
      },
      fontFamily: {
        // 数值 / ID / 日志：等宽承载，列对齐后表格读感稳定
        // 仅系统字体，无网络字体（零外部依赖）
        mono: ['Consolas', "'Liberation Mono'", 'monospace'],
        // 标题：Bahnschrift 是 Windows 自带的技术向字体，无外部依赖
        display: ["'Bahnschrift'", "'DIN Alternate'", "'Segoe UI Variable Display'", 'sans-serif'],
      },
      boxShadow: {
        panel: '0 1px 2px rgba(16,24,40,0.04), 0 6px 20px rgba(16,24,40,0.06)',
        glow: '0 0 0 1px rgba(8,145,178,0.25), 0 0 18px rgba(8,145,178,0.12)',
      },
    },
  },
  plugins: [],
  corePlugins: {
    preflight: false,
  },
}
