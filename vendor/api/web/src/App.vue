<template>
  <!-- theme algorithm makes portaled Ant Design overlays follow the same mode. -->
  <a-config-provider :theme="themeConfig" :locale="zhCN">
    <a-app>
      <router-view />
    </a-app>
  </a-config-provider>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { theme as antTheme } from 'ant-design-vue'
import zhCN from 'ant-design-vue/es/locale/zh_CN'
import { themeStore } from '@/stores/theme'

const themeConfig = computed(() => {
  const dark = themeStore.isDark.value
  const ink = dark
    ? { primary: '#f1f0f8', secondary: '#b7b5ca', tertiary: '#9091aa', quaternary: '#66677d' }
    : { primary: '#242233', secondary: '#514e63', tertiary: '#777386', quaternary: '#a5a2b4' }
  const surface = dark
    ? { base: '#11121c', container: '#191a29', elevated: '#202132', border: '#41435b', borderSecondary: '#303147' }
    : { base: '#f3f2f8', container: '#ffffff', elevated: '#ffffff', border: '#d0cbdc', borderSecondary: '#e4e1ed' }
  const primary = dark ? '#7763cf' : '#6450cb'

  return {
    algorithm: dark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
    token: {
      colorPrimary: primary,
      colorInfo: dark ? '#76c9ed' : '#16729e',
      colorSuccess: dark ? '#57d49b' : '#07864e',
      colorWarning: dark ? '#ffbd73' : '#bc650f',
      colorError: dark ? '#ff7b83' : '#c93646',
      colorBgBase: surface.base,
      colorBgContainer: surface.container,
      colorBgElevated: surface.elevated,
      colorBgLayout: surface.base,
      colorBorder: surface.border,
      colorBorderSecondary: surface.borderSecondary,
      colorText: ink.primary,
      colorTextSecondary: ink.secondary,
      colorTextTertiary: ink.tertiary,
      colorTextQuaternary: ink.quaternary,
      boxShadowTertiary: dark
        ? '0 2px 8px rgba(0, 0, 0, 0.22), 0 12px 28px rgba(0, 0, 0, 0.14)'
        : '0 1px 2px rgba(24, 20, 44, 0.04), 0 4px 14px rgba(24, 20, 44, 0.06)',
      borderRadius: 10,
      borderRadiusLG: 14,
      borderRadiusSM: 8,
      controlHeight: 34,
      fontSize: 13,
      fontFamily:
        "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
      wireframe: false,
    },
    components: {
      Card: { colorBgContainer: surface.container },
      Table: {
        headerBg: dark ? '#202132' : '#f8f7fb',
        headerColor: ink.secondary,
        rowHoverBg: dark ? '#292a3e' : '#eeedf5',
        borderColor: surface.borderSecondary,
      },
      Menu: {
        itemBg: 'transparent',
        subMenuItemBg: 'transparent',
        itemSelectedBg: dark ? 'rgba(142, 125, 229, 0.16)' : 'rgba(100, 80, 203, 0.09)',
        itemSelectedColor: primary,
        itemColor: ink.secondary,
        itemHoverBg: dark ? 'rgba(255,255,255,0.06)' : 'rgba(29, 26, 48, 0.04)',
        itemHoverColor: ink.primary,
      },
      Tabs: { inkBarColor: primary, itemSelectedColor: primary, itemHoverColor: primary },
      Dropdown: { borderRadiusSM: 10 },
      Radio: {
        buttonSolidCheckedBg: primary,
        buttonSolidCheckedHoverBg: dark ? '#b4a8ff' : '#5140b0',
      },
    },
  }
})
</script>
