<template>
  <div>
    <a-alert
      :type="!kaHealth ? 'info' : (kaHealth.keepalive.enabled && (channel === 'qwenwork' || schedForm.checkin) ? 'success' : 'warning')"
      show-icon
    >
      <template #message>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span>
              <b>{{ channel === 'qwenwork' ? '每日自动保活：' : '每日自动签到：' }}</b>
              <template v-if="!kaHealth">
                正在读取排程配置…
              </template>
              <template v-else-if="kaHealth.keepalive.enabled && (channel === 'qwenwork' || schedForm.checkin)">
                已开启（每日 {{ String(kaHealth.keepalive.hour).padStart(2, '0') }}:{{ String(kaHealth.keepalive.minute).padStart(2, '0') }} 触发，{{ descText }}）
              </template>
              <template v-else>
                未开启（点击右侧「{{ btnLabel }}」开启）
              </template>
            </span>
            <span v-if="kaHealth?.keepalive.next_run_at" class="text-xs text-slate-400 ml-2">
              · 下次执行 {{ fmtIsoTime(kaHealth.keepalive.next_run_at) }}
            </span>
            <span v-if="kaHealth?.keepalive.last_run_at" class="text-xs text-slate-400 ml-2">
              · 上次执行 {{ fmtIsoTime(kaHealth.keepalive.last_run_at) }}
              <template v-if="lastSummary">（{{ lastSummary }}）</template>
            </span>
          </div>
          <a-space :size="8">
            <a-button size="small" type="primary" ghost @click="openModal">{{ btnLabel }}</a-button>
            <a-button size="small" :loading="kaRunning" @click="onRunNow">
              立即执行一轮
            </a-button>
          </a-space>
        </div>
      </template>
    </a-alert>

    <a-modal
      v-model:open="schedOpen"
      :title="`${channelName} · 每日自动签到与保活设置`"
      :confirm-loading="schedSaving"
      ok-text="保存"
      cancel-text="取消"
      @ok="saveSched"
    >
      <div class="space-y-3">
        <div class="flex items-center justify-between">
          <span>启用每日自动调度</span>
          <a-switch v-model:checked="schedForm.enabled" />
        </div>
        <div class="flex items-center justify-between">
          <span>自动签到（搭子 / TRAE / Qoder / WorkBuddy）</span>
          <a-switch v-model:checked="schedForm.checkin" />
        </div>
        <div class="text-xs text-slate-400 -mt-2">
          开启后，每天定时对所有启用中的账号执行：Token 主动续期 → 每日自动签到（含活动/活跃打卡）→ 查余额并自动解冻有余额的冷却账号。
        </div>
        <div class="flex items-center justify-between">
          <span>每日触发时间</span>
          <a-space>
            <a-input-number v-model:value="schedForm.hour" :min="0" :max="23" style="width: 72px" />
            <span>:</span>
            <a-input-number v-model:value="schedForm.minute" :min="0" :max="59" style="width: 72px" />
          </a-space>
        </div>
        <div class="flex items-center justify-between">
          <span>随机后延窗口（分钟）</span>
          <a-input-number v-model:value="schedForm.jitter_minutes" :min="0" :max="120" style="width: 96px" />
        </div>
        <div class="flex items-center justify-between">
          <span>账号间间隔（毫秒）</span>
          <a-input-number v-model:value="schedForm.per_account_delay_ms" :min="0" :max="30000" :step="500" style="width: 96px" />
        </div>
        <div class="text-xs text-slate-400">
          时点 + 随机后延避免每日同一秒并发触发机器特征；若服务重启时当日时点已过且今日未执行，启动时会自动补跑一轮（幂等，已签到账号自动跳过）。
        </div>
      </div>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { App } from 'ant-design-vue'
import { fetchKeepaliveHealth, fetchKeepaliveConfig, saveKeepaliveConfig, runKeepaliveOnce } from '@/api/health'
import type { KeepaliveHealth } from '@/api/health'

const props = defineProps<{
  channel: string
}>()

const emit = defineEmits<{
  (e: 'done'): void
}>()

const { message } = App.useApp()

const kaHealth = ref<KeepaliveHealth | null>(null)
const schedOpen = ref(false)
const schedSaving = ref(false)
const kaRunning = ref(false)
const schedForm = reactive({
  enabled: true,
  checkin: true,
  hour: 8,
  minute: 30,
  jitter_minutes: 30,
  warn_hours: 24,
  per_account_delay_ms: 2000,
})

const NAMES: Record<string, string> = {
  dumate: '百度搭子',
  qwenwork: '千问办公',
  traework: 'TRAE Work',
  qoder: 'Qoder',
  workbuddy: 'WorkBuddy',
}

const channelName = computed(() => NAMES[props.channel] || props.channel)
const btnLabel = computed(() => (props.channel === 'qwenwork' ? '自动保活设置' : '自动签到设置'))
const descText = computed(() =>
  props.channel === 'qwenwork'
    ? '自动续期 Token + 查余额解冻冷却账号'
    : '自动续期 Token + 每日签到领积分 + 查余额解冻',
)

const lastSummary = computed(() => {
  const chKey = props.channel === 'dumate' ? 'web' : props.channel
  const ckList = (kaHealth.value?.keepalive.last_checkin_results || []).filter((r) => r.channel === chKey)
  if (ckList.length) {
    const ok = ckList.filter((r) => r.ok).length
    return `${channelName.value} 签到 ${ok}/${ckList.length}`
  }
  const rfList = (kaHealth.value?.keepalive.last_results || []).filter((r) => r.channel === chKey)
  if (rfList.length) {
    const ok = rfList.filter((r) => r.ok).length
    return `${channelName.value} 保活 ${ok}/${rfList.length}`
  }
  return ''
})

const fmtIsoTime = (iso: string | null) => {
  if (!iso) return '—'
  const t = Date.parse(iso)
  return Number.isFinite(t) ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—'
}

async function loadKeepalive() {
  try {
    const [h, cfg] = await Promise.all([
      fetchKeepaliveHealth().catch(() => null),
      fetchKeepaliveConfig().catch(() => null),
    ])
    if (h) kaHealth.value = h
    if (cfg) {
      schedForm.enabled = cfg.enabled
      schedForm.checkin = cfg.checkin
      schedForm.hour = cfg.hour
      schedForm.minute = cfg.minute
      schedForm.jitter_minutes = cfg.jitter_minutes
      schedForm.warn_hours = cfg.warn_hours
      schedForm.per_account_delay_ms = cfg.per_account_delay_ms
    }
  } catch { /* 忽略 */ }
}

async function openModal() {
  await loadKeepalive()
  schedOpen.value = true
}

async function saveSched() {
  schedSaving.value = true
  try {
    await saveKeepaliveConfig({
      enabled: schedForm.enabled,
      checkin: schedForm.checkin,
      hour: schedForm.hour,
      minute: schedForm.minute,
      jitter_minutes: schedForm.jitter_minutes,
      warn_hours: schedForm.warn_hours,
      per_account_delay_ms: schedForm.per_account_delay_ms,
    })
    message.success('每日自动签到与保活设置已保存并立即生效')
    schedOpen.value = false
    await loadKeepalive()
  } catch (e: any) {
    message.error(e?.response?.data?.error || '保存失败')
  } finally {
    schedSaving.value = false
  }
}

async function onRunNow() {
  kaRunning.value = true
  try {
    await runKeepaliveOnce()
    message.info('已触发自动保活与签到，正在后台执行…')
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500))
      const h = await fetchKeepaliveHealth().catch(() => null)
      if (h) kaHealth.value = h
      if (h && !h.keepalive.running) break
    }
    await loadKeepalive()
    emit('done')
    message.success('本轮自动保活与签到已完成')
  } catch (e: any) {
    message.error(e?.response?.data?.error || '触发失败')
  } finally {
    kaRunning.value = false
  }
}

onMounted(loadKeepalive)
defineExpose({ openModal, reload: loadKeepalive })
</script>
