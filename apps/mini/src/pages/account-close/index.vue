<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { api, ensureLogin } from '@/utils/api';

interface ClosePreview {
  orderCount: number;
  pendingOrderCount: number;
  favoriteCount: number;
  alreadyClosed: boolean;
  closedAt: string | null;
  confirmText: string;
  policy: string;
  notice: string;
}

const preview = ref<ClosePreview | null>(null);
const loading = ref(true);
const error = ref('');
const agreed = ref(false);
const confirmInput = ref('');
const submitting = ref(false);
const closedAt = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const canSubmit = computed(
  () => Boolean(preview.value) && !preview.value?.alreadyClosed && agreed.value && !submitting.value,
);

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/profile/index' }) });
}

function goLegal(): void {
  uni.navigateTo({ url: '/pages/legal/index' });
}

function toggleAgree(): void {
  agreed.value = !agreed.value;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.accountClosePreview();
    preview.value = res.data;
    if (res.data.alreadyClosed) {
      closedAt.value = res.data.closedAt ?? '';
    }
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

/** 勾选确认 → 输入确认文本 → 二次确认弹窗 → 提交（AC-B25-3-19） */
async function submit(): Promise<void> {
  if (!canSubmit.value || !preview.value) {
    return;
  }
  if (confirmInput.value.trim() !== preview.value.confirmText) {
    uni.showToast({ title: `请输入「${preview.value.confirmText}」确认`, icon: 'none' });
    return;
  }
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '确认注销账号',
      content: '注销后无法恢复，历史订单仍保留但手机号将脱敏。确定继续？',
      confirmText: '确认注销',
      confirmColor: '#F2796F',
      cancelText: '再想想',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) {
    return;
  }
  submitting.value = true;
  try {
    const res = await api.closeAccount(confirmInput.value.trim());
    closedAt.value = res.data.closedAt;
    uni.removeStorageSync('sh_mini_token');
    uni.removeStorageSync('sh_user_name');
    uni.showToast({ title: '账号已注销', icon: 'none' });
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    submitting.value = false;
    await load();
  }
}

onLoad(() => {
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">账号注销</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton block" />
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>

    <template v-else-if="preview">
      <view v-if="preview.alreadyClosed" class="result">
        <view class="result__title">账号已注销</view>
        <view class="result__sub">{{ closedAt || preview.closedAt || '' }} 提交</view>
        <view class="result__note">历史订单仍可查询，手机号已脱敏；如非本人操作请联系门店。</view>
        <view class="sh-btn sh-btn--ghost result__btn" @tap="goBack">返回我的</view>
      </view>

      <template v-else>
        <view class="warn">
          注销后无法恢复，历史订单仍保留但手机号将脱敏
        </view>

        <view class="section">
          <view class="section__title">注销影响</view>
          <view class="rows">
            <view class="row"><text class="row__label">历史订单</text><text class="row__value">{{ preview.orderCount }} 单，保留可查，手机号脱敏</text></view>
            <view class="row"><text class="row__label">进行中订单</text><text class="row__value">{{ preview.pendingOrderCount }} 单，请先确认到场或退款安排</text></view>
            <view class="row"><text class="row__label">关注门店</text><text class="row__value">{{ preview.favoriteCount }} 家，将被清除</text></view>
            <view class="row"><text class="row__label">登录身份</text><text class="row__value">微信身份解绑，不可恢复</text></view>
          </view>
        </view>

        <view class="section">
          <view class="section__title">确认注销</view>
          <view class="card">
            <view class="check" @tap="toggleAgree">
              <view class="check__box" :class="{ 'check__box--on': agreed }">{{ agreed ? '✓' : '' }}</view>
              <text class="check__text">我已阅读并同意《用户协议》《隐私政策》，理解注销不可恢复</text>
            </view>
            <view class="field">
              <text class="field__label">请输入「{{ preview.confirmText }}」</text>
              <input
                v-model="confirmInput"
                class="field__input"
                :placeholder="preview.confirmText"
                placeholder-class="input-placeholder"
                :maxlength="20"
              />
            </view>
            <text class="link" @tap="goLegal">查看协议与隐私全文</text>
          </view>
        </view>

        <view class="actions">
          <view
            class="sh-btn"
            :class="{ 'sh-btn--disabled': !canSubmit || confirmInput.trim() !== preview.confirmText }"
            @tap="submit"
          >
            {{ submitting ? '提交中…' : '确认注销账号' }}
          </view>
          <view class="sh-btn sh-btn--ghost" @tap="goBack">暂不注销</view>
        </view>
      </template>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.block {
  height: 300rpx;
  margin-top: 24rpx;
}

.warn {
  margin-top: 24rpx;
  padding: 22rpx 24rpx;
  border: 1rpx solid $m-redline;
  border-radius: 20rpx;
  background: $m-red-bg;
  color: $m-red;
  font-size: 23rpx;
  line-height: 1.6;
}

.section {
  margin-top: 32rpx;
}

.section__title {
  margin-bottom: 16rpx;
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.rows {
  padding: 8rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 20rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid $m-line2;
}

.row:last-child {
  border-bottom: none;
}

.row__label {
  color: $m-muted;
  font-size: 23rpx;
  flex: none;
}

.row__value {
  flex: 1;
  text-align: right;
  color: $m-ink2;
  font-size: 22rpx;
  line-height: 1.6;
}

.card {
  padding: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.check {
  display: flex;
  gap: 14rpx;
  align-items: flex-start;
}

.check__box {
  width: 34rpx;
  height: 34rpx;
  flex: none;
  margin-top: 2rpx;
  border: 1rpx solid $m-line;
  border-radius: 8rpx;
  color: $m-on-brand;
  font-size: 22rpx;
  line-height: 34rpx;
  text-align: center;
}

.check__box--on {
  border-color: $m-brand;
  background: $m-brand;
}

.check__text {
  flex: 1;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.7;
}

.field {
  margin-top: 22rpx;
}

.field__label {
  color: $m-muted;
  font-size: 22rpx;
}

.field__input {
  margin-top: 10rpx;
  height: 88rpx;
  padding: 0 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  color: $m-ink;
  font-size: 25rpx;
}

.link {
  display: inline-block;
  margin-top: 18rpx;
  color: $m-brand;
  font-size: 22rpx;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  margin-top: 36rpx;
}

.result {
  margin-top: 60rpx;
  padding: 40rpx 28rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
  text-align: center;
}

.result__title {
  color: $m-ink;
  font-size: 34rpx;
  font-weight: 650;
}

.result__sub {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 21rpx;
}

.result__note {
  margin-top: 18rpx;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.7;
}

.result__btn {
  margin: 28rpx auto 0;
  width: 280rpx;
}

.error {
  margin-top: 30rpx;
  color: $m-red;
  font-size: 24rpx;
}

.retry {
  margin-top: 20rpx;
}
</style>
