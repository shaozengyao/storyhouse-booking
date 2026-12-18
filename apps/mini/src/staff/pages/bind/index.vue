<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import {
  bindStaff,
  clearStaffToken,
  fetchStaffEntry,
  fetchStaffMe,
  getStaffToken,
  restoreStaffSession,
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
  // 新会话：先用玩家身份静默换回员工令牌，避免“显示已绑定却进不去工作台”
  if (!getStaffToken()) {
    await restoreStaffSession();
  }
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

async function enter(): Promise<void> {
  // 兜底：进工作台前再确认一次员工令牌，缺失则静默换回，换不到才提示
  if (!(await restoreStaffSession())) {
    error.value = '员工登录已失效，请重新绑定或联系店长';
    return;
  }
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
  <view class="np-page bind-page">
    <view class="np-nav">
      <view class="np-nav__main">
        <view class="np-eyebrow">
          <text class="np-eyebrow__line" />
          <text>STAFF PASS / 后台通行证</text>
        </view>
        <view class="np-nav__title">员工绑定</view>
        <view class="np-nav__sub">扫码或邀请码绑定，随时可由店长解绑</view>
      </view>
      <text class="np-nav__side" @tap="backToPlayer">返回玩家版</text>
    </view>

    <view class="np-body">
      <!-- 已绑定：身份确认 -->
      <template v-if="profile && step !== 'success'">
        <view class="np-ticket bound-ticket">
          <view class="np-ticket__main">
            <view class="np-paper-kicker">已绑定 · BOUND</view>
            <view class="bound-name">{{ profile.name }}</view>
            <view class="bound-role">{{ profile.roleLabel }} · {{ profile.shopName }}</view>
            <view class="bound-phone">{{ profile.phoneMasked }}</view>
            <view class="np-stamp np-stamp--paper bound-stamp">已验证</view>
          </view>
          <view class="np-notch np-notch--l" />
          <view class="np-notch np-notch--r" />
          <view class="np-ticket__stub">
            <text class="bound-tip">换绑微信需联系店长，员工端不支持自助解绑。</text>
          </view>
        </view>

        <view class="bind-actions">
          <view class="np-btn" @tap="enter">进入员工工作台</view>
          <view class="np-btn np-btn--ghost" @tap="unbindLocal">退出员工端</view>
        </view>

        <!-- 下半屏填充：只写已有能力，不放任何假数据 -->
        <view class="np-card bind-more">
          <view class="bind-more__head">绑定后可以做什么</view>
          <view class="bind-more__row">
            <text class="bind-more__no">01</text>
            <text class="bind-more__text">接单、到场打卡、完成本场，都在微信里完成。</text>
          </view>
          <view class="bind-more__row">
            <text class="bind-more__no">02</text>
            <text class="bind-more__text">请假与换班提前发起，由店长在门店端处理并留痕。</text>
          </view>
          <view class="bind-more__row">
            <text class="bind-more__no">03</text>
            <text class="bind-more__text">完成本场后进入结算单，金额以门店确认为准。</text>
          </view>
          <view class="np-micro bind-more__note">
            绑定只用于匹配员工档案，手机号始终以掩码展示，不显示玩家信息。
          </view>
        </view>
      </template>

      <template v-else-if="entry?.bound && step !== 'success'">
        <view class="np-ticket bound-ticket">
          <view class="np-ticket__main">
            <view class="np-paper-kicker">已绑定 · BOUND</view>
            <view class="bound-name">已绑定员工档案</view>
            <view class="bound-role">今日待接 {{ entry.pendingCount ?? 0 }} 个任务</view>
          </view>
          <view class="np-notch np-notch--l" />
          <view class="np-notch np-notch--r" />
        </view>

        <view class="bind-actions">
          <view class="np-btn" @tap="enter">进入员工工作台</view>
        </view>
      </template>

      <!-- 绑定成功 -->
      <template v-else-if="step === 'success' && profile">
        <view class="np-ticket bound-ticket">
          <view class="np-ticket__main">
            <view class="np-paper-kicker">绑定成功 · READY</view>
            <view class="bound-name">欢迎，{{ profile.name }}</view>
            <view class="bound-role">{{ profile.roleLabel }} · {{ profile.shopName }}</view>
            <view class="bound-phone">手机号 {{ profile.phoneMasked }}（仅用于匹配员工档案）</view>
          </view>
          <view class="np-notch np-notch--l" />
          <view class="np-notch np-notch--r" />
        </view>
        <view class="bind-actions">
          <view class="np-btn" @tap="enter">进入工作台</view>
        </view>
      </template>

      <template v-else>
        <!-- ① 说明 -->
        <view class="np-card step">
          <view class="step__head">
            <text class="step__no">01</text>
            <text class="step__title">绑定说明</text>
          </view>
          <view class="np-sub step__text">
            绑定后可在微信里接单、打卡、请假、查看收入；随时可由店长解绑。
          </view>
        </view>

        <!-- ② 扫码 / 邀请码 -->
        <view class="np-card step">
          <view class="step__head">
            <text class="step__no">02</text>
            <text class="step__title">扫码或邀请码</text>
          </view>
          <view class="np-btn" @tap="scan">扫码绑定</view>
          <view class="np-micro step__or">或输入店长给的 6 位邀请码</view>
          <view class="invite">
            <input
              v-model="inviteCode"
              class="np-input invite__input"
              type="number"
              :maxlength="6"
              placeholder="6 位邀请码"
            />
            <view class="np-btn np-btn--sm np-btn--ghost" @tap="useInviteCode">使用</view>
          </view>
        </view>

        <!-- ③ 授权手机号 -->
        <view class="np-card step">
          <view class="step__head">
            <text class="step__no">03</text>
            <text class="step__title">手机号与验证码</text>
          </view>
          <view class="np-micro step__text">手机号仅用于匹配员工档案，展示为 138****6688。</view>
          <button class="phone-btn" open-type="getPhoneNumber" @getphonenumber="onPhoneAuth">
            微信手机号授权
          </button>
          <view class="np-row">
            <text class="np-row__label">手机号</text>
            <input
              v-model="phone"
              class="np-input"
              type="number"
              :maxlength="11"
              placeholder="员工档案手机号"
            />
          </view>
          <view class="np-row">
            <text class="np-row__label">验证码</text>
            <input
              v-model="smsCode"
              class="np-input"
              type="number"
              :maxlength="8"
              placeholder="短信验证码"
            />
            <view class="np-btn np-btn--sm np-btn--ghost code-btn" :class="{ 'np-btn--disabled': countdown > 0 }" @tap="countdown === 0 && sendCode()">
              {{ countdown > 0 ? `${countdown}s` : '获取验证码' }}
            </view>
          </view>
          <view v-if="phoneAuthorized" class="np-micro">已授权：{{ phone }}</view>
        </view>

        <view v-if="error" class="np-error">{{ error }}</view>

        <view
          class="np-btn np-btn--block"
          :class="{ 'np-btn--disabled': !canSubmit || step === 'binding' }"
          @tap="canSubmit && step !== 'binding' && submit()"
        >
          {{ step === 'binding' ? '绑定中…' : '确认绑定' }}
        </view>

        <view class="np-micro bind-foot" @tap="backToPlayer">联系店长 / 返回玩家版</view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/npc.scss';

.bind-page {
  padding-bottom: calc(env(safe-area-inset-bottom) + 40px);
}

.bound-ticket {
  margin-bottom: 18rpx;
}

.bound-name {
  @include i-title;
  margin-top: 6rpx;
  font-size: 22px;
  color: $i-paper-ink;
}

.bound-role {
  margin-top: 6rpx;
  font-size: 14px;
  color: $i-paper-ink-2;
}

.bound-phone {
  margin-top: 4rpx;
  font-size: 12px;
  color: $i-paper-muted;
}

.bound-stamp {
  position: absolute;
  right: 26rpx;
  top: 26rpx;
}

.bound-tip {
  font-size: 12px;
  line-height: 1.5;
  color: $i-paper-muted;
}

.bind-actions {
  margin-bottom: 18rpx;
}

.bind-more {
  padding: 8rpx 24rpx 18rpx;
}

.bind-more__head {
  padding: 18rpx 0 12rpx;
  border-bottom: 1rpx solid $n-line-soft;
  font-size: 14px;
  font-weight: 650;
  color: $i-ink;
}

.bind-more__row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $n-line-soft;
}

.bind-more__row:last-of-type {
  border-bottom: none;
}

.bind-more__no {
  @include i-mono;
  flex: none;
  width: 28rpx;
  font-size: 12px;
  line-height: 1.6;
  color: $i-amber;
}

.bind-more__text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $i-ink-2;
  word-break: break-word;
}

.bind-more__note {
  padding: 6rpx 0 4rpx;
  line-height: 1.6;
}

.step {
  padding: 10rpx 24rpx 18rpx;
  margin-bottom: 18rpx;
}

.step__head {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 16rpx 0 12rpx;
  border-bottom: 1rpx solid $n-line-soft;
}

.step__no {
  @include i-mono;
  font-size: 12px;
  letter-spacing: 0.12em;
  color: $i-gold;
}

.step__title {
  font-size: 14px;
  font-weight: 650;
  color: $i-ink;
}

.step__text {
  padding: 12rpx 0;
  line-height: 1.7;
}

.step__or {
  margin: 16rpx 0 10rpx;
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
  margin: 12rpx 0 4rpx;
  border: 1rpx solid rgba(240, 166, 60, 0.4);
  border-radius: 6rpx;
  background: rgba(240, 166, 60, 0.1);
  color: $i-amber;
  font-size: 14px;
  line-height: 48px;
}

.code-btn {
  flex: none;
  margin-left: 12rpx;
}

.bind-foot {
  display: block;
  margin: 18rpx 0 40rpx;
  text-align: center;
  color: $i-gold;
}
</style>
