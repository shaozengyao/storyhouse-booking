<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { api } from '@/utils/api';
import { resolveShopContext } from '@/utils/shop-context';

const shopPhone = ref('');
const shopName = ref('');
const loading = ref(true);
const openIndex = ref(-1);
const contactAvailable = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

/** PL-18 FAQ：上架审核要求的六条固定问答 */
const faqs = [
  {
    q: '怎么退改？',
    a: '开场前 24 小时可在订单详情自助取消并全额退款；不足 24 小时请联系门店协商，是否可改期以门店当日排期为准。',
  },
  {
    q: '拼场不成怎么办？',
    a: '到达拼场截止时间仍未满最低人数，系统自动取消订单并原路全额退款，通常 1–3 个工作日到账。',
  },
  {
    q: '核销码在哪里？',
    a: '支付成功后进入「我的 › 票根」打开订单详情，向前台报核销码（6 位数字）完成入场。',
  },
  {
    q: '箱子什么时候开？',
    a: '到店核销后自动开箱；角色卡按本场分配固定发放。未核销或未分配角色时显示锁定说明，分享不解锁角色卡。',
  },
  {
    q: '迟到还能入场吗？',
    a: '开场后 15 分钟内可入场；超时可能影响同场玩家体验，门店有权调整为其他场次或按规则处理。',
  },
  {
    q: '可以开发票吗？',
    a: '可以，请在到店后向前台提供抬头与税号，或在小程序内联系门店客服登记，门店统一开具。',
  },
  {
    q: '如何投诉？',
    a: '可在本页联系门店客服或致电门店；门店会在 24 小时内响应，平台侧会同步跟进处理结果。',
  },
];

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/profile/index' }) });
}

function toggleFaq(index: number): void {
  openIndex.value = openIndex.value === index ? -1 : index;
}

function callShop(): void {
  if (!shopPhone.value) {
    return;
  }
  uni.makePhoneCall({ phoneNumber: shopPhone.value, fail: () => undefined });
}

onLoad(async () => {
  // #ifdef MP-WEIXIN
  contactAvailable.value = true;
  // #endif
  try {
    const context = await resolveShopContext();
    if (context?.shopId) {
      const shop = await api.getShop(context.shopId);
      shopName.value = shop.data.name;
      shopPhone.value = shop.data.phone ?? '';
    }
  } catch {
    // 门店电话缺失时隐藏拨号项（规格 §2.2）
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">客服与帮助</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton block" />
    <template v-else>
      <view class="contact">
        <view class="contact__title">联系我们</view>
        <view class="contact__sub">{{ shopName || '当前门店' }} · 到店前有疑问都可以问</view>
        <view class="contact__actions">
          <button v-if="contactAvailable" class="sh-btn flex1" open-type="contact">微信客服</button>
          <view v-if="shopPhone" class="sh-btn sh-btn--ghost flex1" @tap="callShop">拨打门店电话</view>
        </view>
        <view v-if="!contactAvailable" class="contact__tip">请在微信中打开或直接致电门店</view>
        <view v-if="shopPhone" class="contact__phone sh-mono">{{ shopPhone }}</view>
      </view>

      <view class="section">
        <view class="section__title">常见问题</view>
        <view class="faq">
          <view v-for="(item, index) in faqs" :key="item.q" class="faq__item" @tap="toggleFaq(index)">
            <view class="faq__head">
              <text class="faq__q">{{ item.q }}</text>
              <text class="faq__arrow" :class="{ 'faq__arrow--open': openIndex === index }">›</text>
            </view>
            <view v-if="openIndex === index" class="faq__a">{{ item.a }}</view>
          </view>
        </view>
      </view>

      <view class="foot-note">
        退款规则详见「协议与隐私」，最终以门店现场公示与平台规则为准。
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.block {
  height: 260rpx;
  margin-top: 24rpx;
}

.contact {
  margin-top: 24rpx;
  padding: 28rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
}

.contact__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.contact__sub {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.contact__actions {
  display: flex;
  gap: 18rpx;
  margin-top: 22rpx;
}

button.sh-btn {
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  line-height: normal;
}

button.sh-btn::after {
  border: 0;
}

.contact__tip {
  margin-top: 14rpx;
  color: $m-amber;
  font-size: 21rpx;
}

.contact__phone {
  margin-top: 12rpx;
  color: $m-faint;
  font-size: 22rpx;
}

.section {
  margin-top: 36rpx;
}

.section__title {
  margin-bottom: 16rpx;
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.faq {
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
  overflow: hidden;
}

.faq__item {
  padding: 24rpx;
  border-bottom: 1rpx solid $m-line2;
}

.faq__item:last-child {
  border-bottom: none;
}

.faq__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.faq__q {
  color: $m-ink2;
  font-size: 25rpx;
}

.faq__arrow {
  color: $m-faint;
  font-size: 28rpx;
  transition: transform $d-2 $e-out;
}

.faq__arrow--open {
  transform: rotate(90deg);
  color: $m-brand;
}

.faq__a {
  margin-top: 12rpx;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.7;
}

.foot-note {
  margin-top: 28rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
}

.flex1 {
  flex: 1;
}
</style>
