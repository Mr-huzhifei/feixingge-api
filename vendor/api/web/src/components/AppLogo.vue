<template>
  <!-- 品牌标记：飞星阁 logo（huzfAPI 同源位图，透明底）。
       登录页、侧栏、favicon 三处共用 /logo.png 这一份。 -->
  <img
    class="app-logo"
    :width="size"
    :height="size"
    src="/logo.png"
    alt="飞星阁"
    role="img"
    aria-label="飞星阁控制台"
  />
</template>

<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 24 })
</script>

<style scoped>
.app-logo {
  display: block;
  flex: none;
  border-radius: 20%;
}
</style>
