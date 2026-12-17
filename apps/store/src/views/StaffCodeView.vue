<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import QRCode from 'qrcode';
import { Refresh } from '@element-plus/icons-vue';
import { staffCodeApi, type StaffAttendanceCode } from '@/api/ops';
import { useShopStore } from '@/stores/shop';

const shopStore = useShopStore();
const data = ref<StaffAttendanceCode | null>(null);
const qrUrl = ref('');
const loading = ref(false);
const clock = ref('');
let timer: number | null = null;

const expiresText = computed(() => (data.value ? data.value.expiresAt.slice(11, 16) : ''));

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    const result = await staffCodeApi.attendanceCode(shopId);
    data.value = result;
    qrUrl.value = await QRCode.toDataURL(result.scene, {
      margin: 1,
      width: 240,
      color: { dark: '#0d1526', light: '#ffffff' },
    });
  } finally {
    loading.value = false;
  }
}

async function copyScene(): Promise<void> {
  if (!data.value) {
    return;
  }
  try {
    await navigator.clipboard.writeText(data.value.scene);
    ElMessage.success('打卡串已复制');
  } catch {
    ElMessage.warning('当前浏览器不支持一键复制，请让员工直接扫码');
  }
}

function tick(): void {
  clock.value = new Date().toLocaleString('zh-CN', { hour12: false });
}

watch(() => shopStore.activeShopId, load);

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
  tick();
  timer = window.setInterval(tick, 1000);
});

onBeforeUnmount(() => {
  if (timer !== null) {
    window.clearInterval(timer);
  }
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">员工打卡码</div>
        <div class="page-sub">仅店长可见 · 按日轮换 · 员工用小程序「扫门店码打卡」扫描</div>
      </div>
      <div class="toolbar">
        <span class="small muted">{{ clock }}</span>
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div class="columns">
      <div class="card">
        <div class="card-head">
          <h2>今日打卡码</h2>
          <span v-if="data" class="small muted">{{ data.date }} 有效至次日 00:00</span>
        </div>
        <div v-if="data" class="code-body">
          <img :src="qrUrl" alt="员工打卡码" class="qr" />
          <div class="code-meta">
            <div class="shop-name">{{ data.shopName }}</div>
            <div class="code-value">{{ data.code }}</div>
            <div class="small muted">扫码串：{{ data.scene }}</div>
            <div class="line">
              <el-button size="small" @click="copyScene">复制打卡串</el-button>
              <span class="small muted">每日 00:00 自动轮换，跨天失效</span>
            </div>
            <div class="invite">
              <div>
                <div class="small muted">员工绑定邀请码（30 分钟轮换）</div>
                <div class="invite__code">{{ data.inviteCode ?? '------' }}</div>
              </div>
              <div class="small muted">
                员工在绑定页输入即可绑定，避免把技术串交出去；{{ data.inviteExpiresAt?.slice(11, 16) }} 过期
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty">加载中…</div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>使用说明</h2>
        </div>
        <ol class="tips">
          <li>本页仅店长可打开，前台请让店长出示或投屏。</li>
          <li>员工在小程序「打卡」页选择「扫门店码」，扫描本页二维码即完成到岗/下班打卡。</li>
          <li>码由服务端按「门店 + 日期」派生，不落库；过期或非本店码会被拒绝。</li>
          <li>员工无法扫码时，可改用定位打卡（需在门店 200 米内）。</li>
          <li>漏打卡仍可在 7 天内提交补卡申请，由店长审批。</li>
        </ol>
        <div class="small muted">{{ expiresText ? `当前码于次日 00:00 失效，请勿截图外传。` : '' }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(280px, 0.8fr);
  gap: 10px;
}

.code-body {
  display: flex;
  gap: 18px;
  align-items: center;
  padding: 6px 0;
}

.qr {
  width: 240px;
  height: 240px;
  border-radius: 10px;
  background: #fff;
  padding: 8px;
}

.code-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.shop-name {
  font-size: 13px;
  color: var(--text-2);
}

.code-value {
  font-size: 30px;
  font-weight: 600;
  letter-spacing: 4px;
  font-variant-numeric: tabular-nums;
}

.line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}

.invite {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}

.invite__code {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 6px;
  color: var(--brand);
  font-variant-numeric: tabular-nums;
}

.tips {
  margin: 4px 0 10px;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
}

.empty {
  padding: 24px 0;
  text-align: center;
  color: var(--text-2);
  font-size: 12px;
}

@media (max-width: 1160px) {
  .columns {
    grid-template-columns: 1fr;
  }

  .code-body {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
