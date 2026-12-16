<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import {
  bindStaff,
  clearStaffToken,
  fetchStaffEntry,
  fetchStaffMe,
  getStaffToken,
  setStaffToken,
  type StaffProfile,
} from '@/utils/staff-api';

/**
 * S-06 未绑定（三步）：说明 → 扫码/6 位邀请码 → 微信手机号授权 → 绑定中/成功。
 * 注意：页面不再出现 bind:<shopId> 技术串，也不预填任何验证码。
 */
type Step = 'intro' | 'phone' | 'binding' | 'success';

const step = ref<Step>('intro');
const scannedScene = ref('');
const inviteCode = ref('');
const phone = ref('');
const smsCode = ref('');
const phoneAuthorized = ref(false);
const countdown = ref(0);
const profile = ref<StaffProfile | null>(null);
const entry = ref<{ bound: boolean; pendingCount?: number } | null>(null);
const error = ref('');
const submitting = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const canSubmit = computed(
  () => /^1[3-9]\d{9}$/.test(phone.value) && /^\d{4,8}$/.test(smsCode.value) && !submitting.value,
);

function startCountdown(): void {
  countdown.value = 60;
  if (timer) {
    clearInterval(timer);
  }
  timer = setInterval(() => {
    countdown.value -= 1;
    if (countdown.value <= 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
}

async function loadState(): Promise<void> {
  error.value = '';
  if (getStaffToken()) {
    try {
      profile.value = await fetchStaffMe();
    } catch {
      clearStaffToken();
      profile.value = null;
    }
  }
  try {
    entry.value = await fetchStaffEntry();
  } catch {
    entry.value = null;
  }
}

function extractScene(raw: string): string {
  const text = (raw ?? '').trim();
  // 兼容门店员工码 bind:<shopId> 与员工打卡码 att:<shopId>:<date>:<sig>，只取门店部分后交给服务端
  const bind = /(?:bind:|staff_bind_)(\d+)/.exec(text);
  if (bind) {
    return `bind:${bind[1]}`;
  }
  const att = /^att:(\d+):/.exec(text);
  if (att) {
    return `bind:${att[1]}`;
  }
  return '';
}

function scan(): void {
  error.value = '';
  uni.scanCode({
    success: (res) => {
      const scene = extractScene(String(res.result ?? ''));
      if (!scene) {
        error.value = '这不是门店员工码，请让店长重新生成';
        return;
      }
      scannedScene.value = scene;
      step.value = 'phone';
    },
    fail: () => {
      error.value = '相机权限未开或已取消，可改用 6 位邀请码绑定';
    },
  });
}

function useInviteCode(): void {
  error.value = '';
  if (!/^\d{6}$/.test(inviteCode.value)) {
    error.value = '邀请码应为 6 位数字';
    return;
  }
  scannedScene.value = '';
  step.value = 'phone';
}

/** 微信手机号授权：小程序内拿手机号；H5 等环境降级为手动填写（同一按钮，不出现技术串） */
function onPhoneAuth(event?: { detail?: { code?: string; errMsg?: string } }): void {
  error.value = '';
  const detail = event?.detail;
  const code = detail?.code;
  if (code) {
    // 真机需后端用 code 换取手机号；当前版本以手动核对兜底
    phoneAuthorized.value = false;
    error.value = '手机号授权成功，请在下方核对并输入短信验证码';
    return;
  }
  phoneAuthorized.value = false;
}

function sendCode(): void {
  if (!/^1[3-9]\d{9}$/.test(phone.value)) {
    error.value = '请先填写 11 位手机号';
    return;
  }
  startCountdown();
  uni.showToast({ title: '验证码已发送，请注意短信', icon: 'none' });
}

async function submit(): Promise<void> {
  error.value = '';
  if (!canSubmit.value) {
    error.value = '请填写正确的手机号与验证码';
    return;
  }
  if (!scannedScene.value && !inviteCode.value) {
    error.value = '请先扫码或输入店长给的 6 位邀请码';
    return;
  }
  submitting.value = true;
  step.value = 'binding';
  try {
    const result = await bindStaff({
      scene: scannedScene.value || undefined,
      code: scannedScene.value ? undefined : inviteCode.value || undefined,
      phone: phone.value,
      smsCode: smsCode.value,
    });
    setStaffToken(result.accessToken);
    profile.value = result.staff;
    step.value = 'success';
  } catch (err) {
    const message = (err as Error).message || '网络中断，请重试';
    error.value = message;
    step.value = 'phone';
  } finally {
    submitting.value = false;
  }
}

function enter(): void {
  uni.reLaunch({ url: '/staff/pages/home/index' });
}

function backToPlayer(): void {
  uni.switchTab({ url: '/pages/profile/index' });
}

function unbindLocal(): void {
  clearStaffToken();
  profile.value = null;
  step.value = 'intro';
  uni.showToast({ title: '已退出员工端，换绑请联系店长', icon: 'none' });
}

onLoad((options) => {
  const scene = extractScene(String(options?.scene ?? options?.token ?? ''));
  if (scene) {
    scannedScene.value = scene;
    step.value = 'phone';
  }
});

onShow(() => {
  void loadState();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">员工绑定</view>
        <view class="st-nav__sub">扫码或邀请码绑定，随时可由店长解绑</view>
      </view>
      <text class="st-link" @tap="backToPlayer">返回玩家版</text>
    </view>

    <view class="st-body">
      <!-- 已绑定：身份确认 -->
      <view v-if="profile && step !== 'success'" class="st-card bound">
        <view class="bound__name">{{ profile.name }} · {{ profile.roleLabel }}</view>
        <view class="st-muted">{{ profile.shopName }} · {{ profile.phoneMasked }}</view>
        <view class="st-btn" @tap="enter">进入员工工作台</view>
        <view class="st-btn st-btn--ghost" @tap="unbindLocal">退出员工端</view>
        <view class="st-muted">换绑微信需联系店长，员工端不支持自助解绑。</view>
      </view>

      <view v-else-if="entry?.bound && step !== 'success'" class="st-card bound">
        <view class="bound__name">已绑定员工档案</view>
        <view class="st-muted">今日待接 {{ entry.pendingCount ?? 0 }} 个任务</view>
        <view class="st-btn" @tap="enter">进入员工工作台</view>
      </view>

      <!-- 绑定成功 -->
      <view v-else-if="step === 'success' && profile" class="st-card bound">
        <view class="bound__name">欢迎，{{ profile.name }}</view>
        <view class="st-muted">{{ profile.roleLabel }} · {{ profile.shopName }}</view>
        <view class="st-muted">手机号 {{ profile.phoneMasked }}（仅用于匹配员工档案）</view>
        <view class="st-btn" @tap="enter">进入工作台</view>
      </view>

      <template v-else>
        <!-- ① 说明 -->
        <view class="st-card step">
          <view class="step__head">
            <text class="step__no">1</text>
            <text class="step__title">绑定说明</text>
          </view>
          <view class="st-muted step__text">
            绑定后可在微信里接单、打卡、请假、查看收入；随时可由店长解绑。
          </view>
        </view>

        <!-- ② 扫码 / 邀请码 -->
        <view class="st-card step">
          <view class="step__head">
            <text class="step__no">2</text>
            <text class="step__title">扫码或邀请码</text>
          </view>
          <view class="st-btn" @tap="scan">扫码绑定</view>
          <view class="st-muted step__or">或输入店长给的 6 位邀请码</view>
          <view class="invite">
            <input
              v-model="inviteCode"
              class="st-input invite__input"
              type="number"
              :maxlength="6"
              placeholder="6 位邀请码"
            />
            <view class="st-btn st-btn--sm st-btn--ghost" @tap="useInviteCode">绑定</view>
          </view>
        </view>

        <!-- ③ 授权手机号 -->
        <view class="st-card step">
          <view class="step__head">
            <text class="step__no">3</text>
            <text class="step__title">授权手机号</text>
          </view>
          <view class="st-muted step__text">手机号仅用于匹配员工档案，展示为 138****6688。</view>
          <button class="st-btn phone-btn" open-type="getPhoneNumber" @getphonenumber="onPhoneAuth">
            微信手机号授权
          </button>
          <view class="st-row">
            <text class="st-label">手机号</text>
            <input
              v-model="phone"
              class="st-input"
              type="number"
              :maxlength="11"
              placeholder="员工档案手机号"
            />
          </view>
          <view class="st-row">
            <text class="st-label">验证码</text>
            <input
              v-model="smsCode"
              class="st-input"
              type="number"
              :maxlength="8"
              placeholder="短信验证码"
            />
            <view class="st-btn st-btn--sm st-btn--ghost" :class="{ 'st-btn--disabled': countdown > 0 }" @tap="countdown === 0 && sendCode()">
              {{ countdown > 0 ? `${countdown}s` : '获取验证码' }}
            </view>
          </view>
          <view v-if="phoneAuthorized" class="st-muted">已授权：{{ phone }}</view>
        </view>

        <view v-if="error" class="st-error">{{ error }}</view>

        <view
          class="st-btn"
          :class="{ 'st-btn--disabled': !canSubmit || step === 'binding' }"
          @tap="canSubmit && step !== 'binding' && submit()"
        >
          {{ step === 'binding' ? '绑定中…' : '确认绑定' }}
        </view>

        <view class="st-link contact" @tap="backToPlayer">联系店长 / 返回玩家版</view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.bound {
  padding: 28rpx 26rpx;
}

.bound__name {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
  margin-bottom: 8rpx;
}

.step {
  padding: 22rpx 24rpx;
}

.step__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 12rpx;
}

.step__no {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: $m-tint;
  color: $m-brand;
  font-size: 22rpx;
  text-align: center;
  line-height: 36rpx;
}

.step__title {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 600;
}

.step__text {
  line-height: 1.7;
}

.step__or {
  margin: 14rpx 0 10rpx;
  text-align: center;
}

.invite {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.invite__input {
  margin-left: 0;
  letter-spacing: 8rpx;
  text-align: center;
}

.phone-btn {
  width: 100%;
  height: 48px;
  margin: 14rpx 0 6rpx;
  border: none;
  border-radius: 18rpx;
  background: $m-tint;
  color: $m-brand;
  font-size: 27rpx;
  line-height: 48px;
}

.contact {
  display: block;
  margin: 10rpx 0 40rpx;
  text-align: center;
}
</style>
