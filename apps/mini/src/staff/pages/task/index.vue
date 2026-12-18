<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  acceptTask,
  appendTimeLog,
  cancelTaskHold,
  completeTask,
  ensureStaffSession,
  fetchTaskDetail,
  fetchTimeline,
  formatTime,
  rejectTask,
  TIME_EVENT_LABEL,
  yuan,
  type StaffTask,
  type TaskTimeEvent,
  type TimelineResult,
} from '@/utils/staff-api';
import { clockOf } from '@/utils/staff-p0';
import { npcStatusLabel } from '@/utils/staff-npc';

const task = ref<StaffTask | null>(null);
const timeline = ref<TimelineResult | null>(null);
const loading = ref(true);
const error = ref('');
const sheetOpen = ref(false);
const reason = ref('TEMPORARY');
const remark = ref('');
const submitting = ref(false);
const acting = ref('');

const REASONS = [
  { key: 'TEMPORARY', label: '临时有事' },
  { key: 'UNFAMILIAR', label: '角色不熟' },
  { key: 'SICK', label: '身体不适' },
  { key: 'TIME_CONFLICT', label: '时间冲突' },
  { key: 'OTHER', label: '其他' },
];

/** 无接口字段可依的现场通用提醒，只写可执行动作 */
const REMINDERS = [
  '手机静音，场内不接打电话；对讲只在场控频道确认节点。',
  '走员工通道，不穿过观众席；道具用完放回原位。',
];

const ROLE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

const canReject = computed(() => reason.value !== 'OTHER' || remark.value.trim().length >= 5);
const isHeld = computed(() => task.value?.conflictHold === 'PENDING');
const statusLabel = computed(() => (task.value ? npcStatusLabel(task.value) : ''));
const scene = computed(() => timeline.value?.task ?? null);
const roleLabel = computed(() => (task.value ? ROLE_LABEL[task.value.roleType] ?? task.value.roleType : ''));
const canShift = computed(() => task.value?.status === 'ACCEPTED' && !isHeld.value);
const pageTitle = computed(() => task.value?.themeName || '任务详情');

function stampTone(): string {
  if (!task.value || isHeld.value) {
    return 'hold';
  }
  switch (task.value.status) {
    case 'OPEN':
      return 'open';
    case 'ACCEPTED':
      return 'accepted';
    case 'CHECKED_IN':
      return 'checked';
    case 'PENDING_REASSIGN':
    case 'ABSENT':
      return 'hold';
    default:
      return 'done';
  }
}

async function load(id: string): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const [detail, logs] = await Promise.all([fetchTaskDetail(id), fetchTimeline(id)]);
    task.value = detail;
    timeline.value = logs;
  } catch (err) {
    error.value = (err as Error).message || '任务加载失败';
  } finally {
    loading.value = false;
  }
}

async function onCancelHold(): Promise<void> {
  if (!task.value) {
    return;
  }
  try {
    await cancelTaskHold(task.value.id);
    uni.showToast({ title: '已撤销待确认', icon: 'none' });
    await load(task.value.id);
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

async function onEvent(event: TaskTimeEvent, label: string): Promise<void> {
  if (!task.value || acting.value) {
    return;
  }
  acting.value = event;
  try {
    const result = await appendTimeLog(task.value.id, event);
    uni.showToast({
      title: result.idempotent ? `${label}已记录` : `已记录${label}`,
      icon: 'none',
    });
    await load(task.value.id);
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    acting.value = '';
  }
}

function confirmReject(): void {
  if (!canReject.value || !task.value) {
    return;
  }
  submitting.value = true;
  rejectTask(task.value.id, reason.value, remark.value.trim() || undefined)
    .then(() => {
      sheetOpen.value = false;
      uni.showToast({ title: '已拒单，店长会重新安排', icon: 'none' });
      void load(task.value!.id);
    })
    .catch((err) => uni.showToast({ title: (err as Error).message, icon: 'none' }))
    .finally(() => {
      submitting.value = false;
    });
}

async function onAccept(): Promise<void> {
  if (!task.value) {
    return;
  }
  try {
    await acceptTask(task.value.id);
    uni.showToast({ title: '已接单', icon: 'none' });
    await load(task.value.id);
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes('冲突')) {
      uni.showModal({
        title: '时间冲突',
        content: `${message}。仍要接单将提交店长确认。`,
        confirmText: '提交确认',
        success: async (result) => {
          if (!result.confirm || !task.value) {
            return;
          }
          try {
            await acceptTask(task.value.id, true);
            uni.showToast({ title: '已提交，等待店长确认', icon: 'none' });
            await load(task.value.id);
          } catch (inner) {
            uni.showToast({ title: (inner as Error).message, icon: 'none' });
          }
        },
      });
    } else {
      uni.showToast({ title: message, icon: 'none' });
    }
  }
}

/** 完成本场不可撤销：先确认后果，再提交 */
function onComplete(): void {
  if (!task.value) {
    return;
  }
  uni.showModal({
    title: '完成本场',
    content: '完成后本场记为已完成，收入按门店确认结算，不能自行撤销。',
    confirmText: '确认完成',
    success: async (result) => {
      if (!result.confirm || !task.value) {
        return;
      }
      try {
        await completeTask(task.value.id);
        uni.showToast({ title: '本场已记录', icon: 'none' });
        await load(task.value.id);
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      }
    },
  });
}

function goCheckin(): void {
  uni.reLaunch({ url: '/staff/pages/checkin/index' });
}

function goLeave(): void {
  uni.reLaunch({ url: '/staff/pages/leave/index' });
}

function goIncome(): void {
  uni.reLaunch({ url: '/staff/pages/income/index' });
}

function goShift(): void {
  if (!task.value) {
    return;
  }
  uni.navigateTo({ url: `/staff/pages/shift/index?taskId=${task.value.id}` });
}

function goSettlement(): void {
  // 结算单按本月口径（玩家版已改为进入时取当前月），不再传月份参数
  uni.navigateTo({ url: '/staff/pages/settlement/index' });
}

function goTimeline(): void {
  uni.navigateTo({ url: '/staff/pages/timeline/index' });
}

function back(): void {
  uni.reLaunch({ url: '/staff/pages/home/index' });
}

onLoad((options) => {
  if (!ensureStaffSession()) {
    return;
  }
  void load(String(options?.id ?? ''));
});
</script>

<template>
  <view class="np-page task-page">
    <view class="np-nav">
      <view class="np-nav__back" @tap="back">‹</view>
      <view class="np-nav__main">
        <view class="np-eyebrow">
          <text class="np-eyebrow__line" />
          <text>CALL SHEET / 任务</text>
        </view>
        <view class="np-nav__title">任务详情</view>
        <view class="np-nav__sub">只展示场次与角色，不含玩家信息</view>
      </view>
      <text class="np-nav__side" @tap="goTimeline">时间轴 ›</text>
    </view>

    <view class="np-body">
      <view v-if="error" class="np-error">{{ error }}</view>
      <view v-else-if="loading" class="np-empty">正在加载…</view>

      <template v-else-if="task && scene">
        <!-- 状态条：文字 + 颜色 + 边框三重编码 -->
        <view class="status-strip">
          <view class="status-strip__left">
            <text class="np-stamp" :class="`np-stamp--${stampTone()}`">{{ statusLabel }}</text>
            <text class="np-sub status-strip__theme">{{ pageTitle }} · {{ scene.roomName }}</text>
          </view>
          <text class="np-micro">{{ formatTime(task.startAt) }}</text>
        </view>

        <view v-if="isHeld" class="np-card hold-note">
          已提交店长确认，确认前任务不会被派给他人；开场前 60 分钟未处理将自动释放。
        </view>

        <!-- ① 角色卡条：角色位 + 角色名 + 到场，卡面只放本场事实 -->
        <view class="np-ticket role-ticket">
          <view class="np-ticket__main">
            <view class="np-paper-kicker">本场角色 · ROLE</view>
            <view class="role-name">
              <text class="role-name__type">{{ roleLabel }}</text>
              <text class="np-role np-role--paper">{{ task.characterName || '按标准流程' }}</text>
            </view>
          </view>
          <view class="np-notch np-notch--l" />
          <view class="np-notch np-notch--r" />
          <view class="np-ticket__stub role-strip">
            <text class="role-strip__cell">角色位 {{ roleLabel }}</text>
            <text class="role-strip__cell">{{ scene.roomName }}</text>
            <text class="role-strip__cell">{{ clockOf(scene.callTime) }} 到场</text>
          </view>
        </view>

        <!-- ② 时间 ③ 场地 -->
        <view class="np-card block">
          <view class="block__head">
            <text class="block__title">时间与场地</text>
            <text class="np-micro">计划时间仅作引导</text>
          </view>
          <view class="time-grid">
            <view class="time-cell">
              <text class="time-cell__value">{{ clockOf(scene.callTime) }}</text>
              <text class="time-cell__label">到场</text>
            </view>
            <view class="time-cell">
              <text class="time-cell__value time-cell__value--main">{{ clockOf(scene.showAt) }}</text>
              <text class="time-cell__label">开演</text>
            </view>
            <view class="time-cell">
              <text class="time-cell__value">{{ clockOf(scene.releaseAt) }}</text>
              <text class="time-cell__label">收工</text>
            </view>
          </view>
          <view class="np-row">
            <text class="np-row__label">主题</text>
            <text class="np-row__value">{{ task.themeName }}</text>
          </view>
          <view class="np-row">
            <text class="np-row__label">场地</text>
            <text class="np-row__value">{{ scene.shopName }} · {{ scene.roomName }}</text>
          </view>
          <view class="np-row">
            <text class="np-row__label">本场人数</text>
            <text class="np-row__value">{{ task.playerCount ? `${task.playerCount} 人` : '待确认' }}</text>
          </view>
          <view class="np-row">
            <text class="np-row__label">妆造</text>
            <text class="np-row__value">
              {{ scene.makeupMin }} 分钟 · {{ scene.defaultCallTime ? `按默认提前 30 分钟（${clockOf(scene.callTime)}）` : '按门店配置' }}
            </text>
          </view>
          <view class="np-row">
            <text class="np-row__label">等戏</text>
            <text class="np-row__value">{{ scene.standbyOngoing ? '进行中' : scene.standbyMinutes ? `${scene.standbyMinutes} 分钟` : '无' }}</text>
          </view>
        </view>

        <!-- ④ 服装提示卡：只用已有 costumeNote，不编造剧照或台词 -->
        <view class="np-card block">
          <view class="block__head">
            <text class="block__title">服装 · COSTUME</text>
            <text class="np-micro">以门店实际发放为准</text>
          </view>
          <view class="costume-line">{{ task.costumeNote || '按店内标准服装' }}</view>
          <view class="np-micro costume-tip">换装在开演前完成，离场前交回服装间。</view>
        </view>

        <!-- ⑤ 提醒列表：可执行的现场提醒 + 接口里已有的本场备注 -->
        <view class="np-card block">
          <view class="block__head">
            <text class="block__title">本场提醒</text>
            <text class="np-micro">系统口吻 · 不是角色台词</text>
          </view>
          <view v-for="(item, index) in REMINDERS" :key="item" class="warn-row">
            <text class="warn-row__no">{{ index + 1 }}</text>
            <text class="warn-row__text">{{ item }}</text>
          </view>
          <view v-if="task.note" class="np-row">
            <text class="np-row__label">本场备注</text>
            <text class="np-row__value">{{ task.note }}</text>
          </view>
          <view v-if="task.status === 'PENDING_REASSIGN'" class="np-row">
            <text class="np-row__label">状态</text>
            <text class="np-row__value">已提交店长重新安排，新任务会出现在工作台</text>
          </view>
        </view>

        <!-- 实际时间记录（现有能力，只读列表 + 可补记节点） -->
        <view v-if="timeline?.logs.length" class="np-card block">
          <view class="block__head">
            <text class="block__title">时间记录</text>
            <text class="np-micro">实际发生时间</text>
          </view>
          <view v-for="log in timeline.logs" :key="log.id" class="log-row">
            <text class="log-row__time">{{ clockOf(log.occurredAt) }}</text>
            <text class="log-row__label">{{ TIME_EVENT_LABEL[log.event] || log.eventLabel }}</text>
            <text v-if="log.note" class="np-micro log-row__note">{{ log.note }}</text>
          </view>
        </view>

        <view v-if="timeline?.nextActions.length" class="node-actions">
          <text class="np-micro node-actions__label">补记实际时间</text>
          <view
            v-for="action in timeline.nextActions"
            :key="action.event"
            class="np-btn np-btn--sm np-btn--ghost node-chip"
            :class="{ 'np-btn--disabled': acting === action.event }"
            @tap="onEvent(action.event, action.label)"
          >
            {{ action.label }}
          </view>
        </view>

        <!-- 费用：下沉，金额带“以门店确认为准” -->
        <view class="np-card block">
          <view class="block__head">
            <text class="block__title">本场结算（预估）</text>
            <text class="fee-total">¥{{ yuan(scene.fee.total) }}</text>
          </view>
          <view class="np-row"><text class="np-row__label">场费</text><text class="np-row__value">¥{{ yuan(scene.fee.base) }}</text></view>
          <view class="np-row"><text class="np-row__label">妆造</text><text class="np-row__value">¥{{ yuan(scene.fee.makeup) }}</text></view>
          <view class="np-row"><text class="np-row__label">交通</text><text class="np-row__value">¥{{ yuan(scene.fee.transport) }}</text></view>
          <view class="np-row">
            <text class="np-row__label">等戏参考</text>
            <text class="np-row__value">¥{{ yuan(scene.fee.waitReference) }}（不计费）</text>
          </view>
          <view class="np-micro fee-note">
            完成本场后才会进入结算单；这里是预估，以门店确认为准（场费 + 妆造 + 交通计入合计）
          </view>
        </view>

        <view class="np-micro later-note">
          本场手册、到齐确认、异常上报为后续版本能力，当前版本不提供。
        </view>
      </template>
    </view>

    <!-- 底部固定操作：拇指区，主行动唯一 -->
    <view v-if="task && !loading" class="np-fixed-action task-actions">
      <template v-if="isHeld">
        <view class="np-btn" @tap="onCancelHold">撤销待确认</view>
      </template>
      <template v-else-if="task.status === 'OPEN'">
        <view class="np-btn" @tap="onAccept">接单</view>
        <view class="np-btn np-btn--ghost task-actions__ghost" @tap="sheetOpen = true">拒单</view>
      </template>
      <template v-else-if="task.status === 'ACCEPTED'">
        <view class="np-btn" @tap="goCheckin">到场打卡</view>
        <view v-if="canShift" class="np-btn np-btn--ghost task-actions__ghost" @tap="goShift">换班</view>
        <view v-else class="np-btn np-btn--ghost task-actions__ghost" @tap="goLeave">请假</view>
      </template>
      <template v-else-if="task.status === 'CHECKED_IN'">
        <view class="np-btn" @tap="onComplete">完成本场</view>
        <view class="np-btn np-btn--ghost task-actions__ghost" @tap="goIncome">我的收入</view>
      </template>
      <template v-else-if="task.status === 'DONE'">
        <view class="np-btn" @tap="goSettlement">查看结算单</view>
        <view class="np-btn np-btn--ghost task-actions__ghost" @tap="goIncome">我的收入</view>
      </template>
      <template v-else>
        <view class="np-btn np-btn--ghost" @tap="back">返回工作台</view>
      </template>
    </view>

    <view v-if="sheetOpen" class="np-sheet-mask" @tap="sheetOpen = false">
      <view class="np-sheet" @tap.stop>
        <view class="sheet-title">拒单原因</view>
        <view class="sheet-reasons">
          <view
            v-for="item in REASONS"
            :key="item.key"
            class="np-chip"
            :class="{ 'np-chip--on': reason === item.key }"
            @tap="reason = item.key"
          >
            {{ item.label }}
          </view>
        </view>
        <textarea
          v-model="remark"
          class="np-textarea"
          :maxlength="200"
          :placeholder="reason === 'OTHER' ? '请填写至少 5 个字的原因' : '补充说明（可选）'"
        />
        <view class="np-micro sheet-tip">拒单后任务将进入待改派，店长会重新安排。</view>
        <view class="np-btn" :class="{ 'np-btn--disabled': !canReject || submitting }" @tap="canReject && !submitting && confirmReject()">
          {{ submitting ? '提交中…' : '确认拒单' }}
        </view>
        <view class="np-btn np-btn--ghost" @tap="sheetOpen = false">取消</view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/npc.scss';

.task-page {
  padding-bottom: calc(env(safe-area-inset-bottom) + 130px);
}

.status-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 8rpx 2rpx 16rpx;
}

.status-strip__left {
  display: flex;
  align-items: center;
  gap: 14rpx;
  min-width: 0;
}

.status-strip__theme {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hold-note {
  padding: 20rpx 24rpx;
  font-size: 13px;
  line-height: 1.7;
  color: #ffd27a;
  margin-bottom: 18rpx;
}

.role-ticket {
  margin-bottom: 18rpx;
}

.role-name {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  flex-wrap: wrap;
  margin-top: 6rpx;
}

.role-name__type {
  @include i-mono;
  font-size: 12px;
  letter-spacing: 0.12em;
  color: $i-vermilion-deep;
}

.role-name .np-role {
  font-size: 22px;
}

.role-strip {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8rpx;
}

.role-strip__cell {
  @include i-mono;
  font-size: 12px;
  color: $i-paper-muted;
}

.costume-line {
  margin-top: 14rpx;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.5;
  color: $i-ink;
  word-break: break-word;
}

.costume-tip {
  padding: 8rpx 0 16rpx;
}

.warn-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $n-line-soft;
}

.warn-row:last-of-type {
  border-bottom: none;
}

.warn-row__no {
  @include i-mono;
  flex: none;
  width: 28rpx;
  font-size: 12px;
  line-height: 1.6;
  color: $i-amber;
}

.warn-row__text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $i-ink-2;
  word-break: break-word;
}

.block {
  padding: 8rpx 24rpx 4rpx;
  margin-bottom: 18rpx;
}

.block__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
  padding: 18rpx 0 10rpx;
  border-bottom: 1rpx solid $n-line-soft;
}

.block__title {
  font-size: 14px;
  font-weight: 650;
  color: $i-ink;
}

.time-grid {
  display: flex;
  gap: 12rpx;
  padding: 16rpx 0 12rpx;
}

.time-cell {
  flex: 1;
  min-width: 0;
  padding: 14rpx 10rpx;
  border: 1rpx solid $n-line;
  border-radius: 4rpx;
  text-align: center;
  background: rgba(255, 255, 255, 0.02);
}

.time-cell__value {
  @include i-mono;
  display: block;
  font-size: 19px;
  color: $i-ink;
  line-height: 1.1;
}

.time-cell__value--main {
  color: $i-amber;
}

.time-cell__label {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  color: $i-muted;
}

.log-row {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $n-line-soft;
  font-size: 13px;
}

.log-row:last-child {
  border-bottom: none;
}

.log-row__time {
  @include i-mono;
  flex: none;
  width: 92rpx;
  color: $i-amber;
}

.log-row__label {
  flex: none;
  color: $i-ink;
}

.log-row__note {
  flex: 1;
  text-align: right;
}

.node-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12rpx;
  margin: 4rpx 0 18rpx;
}

.node-actions__label {
  flex: 1 0 100%;
  margin-bottom: 2rpx;
}

.node-chip {
  flex: 0 0 auto;
  padding: 0 30rpx;
}

.fee-total {
  @include i-mono;
  font-size: 16px;
  font-weight: 700;
  color: $i-ink;
}

.fee-note {
  padding: 12rpx 0 16rpx;
}

.later-note {
  margin: 8rpx 4rpx 20rpx;
  line-height: 1.7;
}

.task-actions .np-btn {
  flex: 1;
}

.task-actions__ghost {
  flex: 0 0 34% !important;
}

/* 按下态：只动 transform，不改变宽度 */
.task-actions .np-btn:active {
  transform: translateY(2px);
}

.sheet-title {
  @include i-title;
  font-size: 17px;
  color: $i-ink;
  margin-bottom: 16rpx;
}

.sheet-reasons {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.sheet-tip {
  margin: 12rpx 0;
}
</style>
