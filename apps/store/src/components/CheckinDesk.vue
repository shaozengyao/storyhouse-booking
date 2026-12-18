<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { AxiosError } from 'axios';
import { ordersApi, type CheckinLookupResult } from '@/api/orders';
import { useShopStore } from '@/stores/shop';
import { useAuthStore } from '@/stores/auth';
import type { ApiResponse } from '@/types/api';
import { timeOf } from '@/utils/format';

const props = withDefaults(defineProps<{ variant?: 'desktop' | 'field' }>(), {
  variant: 'desktop',
});

const shopStore = useShopStore();
const auth = useAuthStore();
const code = ref('');
const inputRef = ref<HTMLInputElement | null>(null);
const submitting = ref(false);
const loading = ref(false);
const successFlash = ref(false);
const errorFlash = ref(false);

type ResultKind =
  | 'success'
  | 'notfound'
  | 'slot'
  | 'duplicate'
  | 'cancelled'
  | 'window'
  | 'network';

interface ResultState {
  kind: ResultKind;
  title: string;
  detail: string;
  next: string;
  order?: CheckinLookupResult['order'];
  window?: { startAt: string; endAt: string };
  canForce?: boolean;
  usedAt?: string | null;
  usedBy?: string | null;
  checkedAt?: string;
}

const result = ref<ResultState | null>(null);
const recent = ref<Array<{ time: string; name: string; theme: string; ok: boolean; label: string }>>([]);

const isField = computed(() => props.variant === 'field');
const isManager = computed(() => Boolean(auth.user?.roles.includes('SHOP_MANAGER')));

function focusInput(): void {
  void nextTick(() => inputRef.value?.focus());
}

function nowLabel(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function pushRecent(state: ResultState): void {
  const name = state.order?.contactName ?? '—';
  const theme = state.order?.themeName ?? '—';
  recent.value = [
    {
      time: nowLabel(),
      name,
      theme,
      ok: state.kind === 'success',
      label: state.kind === 'success' ? '成功' : state.title,
    },
    ...recent.value,
  ].slice(0, 5);
}

function clearInput(): void {
  code.value = '';
  focusInput();
}

function extractError(err: unknown): { status?: number; code?: number; message: string; data?: unknown } {
  const axiosError = err as AxiosError<ApiResponse<unknown>>;
  const body = axiosError?.response?.data as
    | { code?: number; message?: string; data?: unknown }
    | undefined;
  return {
    status: axiosError?.response?.status,
    code: body?.code,
    message: body?.message ?? (axiosError?.response ? '请求失败，请稍后重试' : '网络中断，请重试'),
    data: body?.data,
  };
}

function applyError(err: unknown): void {
  const info = extractError(err);
  if (!info.status) {
    result.value = {
      kind: 'network',
      title: '网络中断',
      detail: '网络中断，请重试；已输入内容已保留',
      next: '重试 / 手输',
    };
    errorFlash.value = true;
    pushRecent(result.value);
    window.setTimeout(() => (errorFlash.value = false), 400);
    return;
  }

  const payload = (info.data ?? {}) as {
    order?: CheckinLookupResult['order'];
    window?: { startAt: string; endAt: string };
    canForce?: boolean;
    usedAt?: string | null;
    usedByName?: string | null;
  };

  if (info.code === 40900) {
    result.value = {
      kind: 'duplicate',
      title: '重复核销',
      detail: payload.usedAt
        ? `已于 ${timeOf(String(payload.usedAt))} 由${payload.usedByName || '前台'}核销`
        : info.message,
      next: '查看详情 / 店长撤销',
      order: payload.order,
      usedAt: payload.usedAt ?? null,
      usedBy: payload.usedByName ?? null,
    };
  } else if (info.code === 42201) {
    result.value = {
      kind: 'cancelled',
      title: '已取消 / 已退款',
      detail: '订单已取消，不能核销',
      next: '联系店长',
      order: payload.order,
    };
  } else if (info.code === 42203) {
    result.value = {
      kind: 'slot',
      title: '场次不符',
      detail: info.message,
      next: '显示正确场次',
      order: payload.order,
    };
  } else if (info.code === 42204) {
    result.value = {
      kind: 'window',
      title: '窗口外',
      detail: info.message,
      next: payload.canForce ? '店长确认后可补录（需原因）' : '联系店长',
      order: payload.order,
      window: payload.window,
      canForce: Boolean(payload.canForce),
    };
  } else if (info.status === 404) {
    result.value = {
      kind: 'notfound',
      title: '订单不存在',
      detail: '没有找到这个核销码，请核对 6 位数字',
      next: '重输 / 用订单号后 4 位 + 手机后 4 位检索',
    };
  } else {
    result.value = {
      kind: 'notfound',
      title: '无法核销',
      detail: info.message,
      next: '重输 / 联系店长',
    };
  }
  errorFlash.value = true;
  pushRecent(result.value);
  window.setTimeout(() => (errorFlash.value = false), 400);
}

async function confirmCheckin(
  orderId: string,
  force = false,
  reason?: string,
): Promise<void> {
  submitting.value = true;
  try {
    await ordersApi.checkin(orderId, force, true, reason);
    const order = result.value?.order;
    const current = result.value;
    result.value = {
      kind: 'success',
      title: '核销成功',
      detail: `${nowLabel()} · ${order?.contactName ?? ''} · ${order?.seats ?? 0} 人 · 尾款 ${
        order && order.paidAmount < order.totalAmount ? '未结清' : '已结清'
      }`,
      next: '自动清空，等下一位',
      order,
      checkedAt: nowLabel(),
    };
    successFlash.value = true;
    pushRecent(result.value);
    window.setTimeout(() => (successFlash.value = false), 400);
    clearInput();
    if (current?.kind === 'window') {
      ElMessage.success('已补录核销');
    }
  } catch (err) {
    applyError(err);
  } finally {
    submitting.value = false;
  }
}

async function submit(): Promise<void> {
  if (submitting.value || loading.value) {
    return;
  }
  const value = code.value.trim();
  if (!/^\d{6}$/.test(value)) {
    result.value = {
      kind: 'notfound',
      title: '订单不存在',
      detail: '没有找到这个核销码，请核对 6 位数字',
      next: '重输 / 6 位数字',
    };
    errorFlash.value = true;
    window.setTimeout(() => (errorFlash.value = false), 400);
    focusInput();
    return;
  }

  const shopId = shopStore.activeShopId;
  if (!shopId) {
    ElMessage.warning('门店尚未加载完成');
    return;
  }

  loading.value = true;
  try {
    const lookup = await ordersApi.lookupCheckin(shopId, value);
    result.value = {
      kind: lookup.inside ? 'success' : 'window',
      title: lookup.inside ? '待确认' : '窗口外',
      detail: lookup.inside
        ? `${lookup.order.contactName} · ${lookup.order.themeName} · ${lookup.order.seats} 人`
        : `核销时间 ${timeOf(lookup.window.startAt)}–${timeOf(lookup.window.endAt)}，当前不在时间窗`,
      next: lookup.inside ? '确认核销' : lookup.canForce ? '店长确认后可补录（需原因）' : '联系店长',
      order: lookup.order,
      window: lookup.window,
      canForce: lookup.canForce,
    };
    if (lookup.inside) {
      await confirmCheckin(lookup.order.orderId, false);
    }
  } catch (err) {
    applyError(err);
  } finally {
    loading.value = false;
  }
}

async function forceCheckin(): Promise<void> {
  const target = result.value;
  if (!target?.order || !target.canForce) {
    return;
  }
  let reason = '';
  try {
    const { value } = await ElMessageBox.prompt('补录核销需填写原因，便于审计', '店长补录', {
      inputValue: '玩家迟到，店长确认补录',
      confirmButtonText: '确认补录',
      cancelButtonText: '返回',
    });
    reason = String(value ?? '').trim();
    if (!reason) {
      ElMessage.warning('请填写补录原因');
      return;
    }
  } catch {
    return;
  }
  await confirmCheckin(target.order.orderId, true, reason);
}

/** 撤销核销：AC-S08 仅店长可见/可操作，前台调用会被 403 */
async function revoke(): Promise<void> {
  const target = result.value;
  if (!target?.order) {
    return;
  }
  let reason = '';
  try {
    const { value } = await ElMessageBox.prompt(
      '撤销后订单回到「已成局」，核销码可重新使用；操作会写入审计。请填写原因。',
      '撤销核销',
      {
        inputValue: '误核销，店长确认撤销',
        confirmButtonText: '确认撤销',
        cancelButtonText: '返回',
        inputValidator: (input: string) =>
          String(input ?? '').trim().length >= 2 ? true : '原因至少 2 个字',
      },
    );
    reason = String(value ?? '').trim();
  } catch {
    return;
  }

  try {
    await ordersApi.revertCheckin(target.order.orderId, reason);
    ElMessage.success('已撤销核销，可重新扫码');
    result.value = {
      kind: 'success',
      title: '已撤销核销',
      detail: '订单已回到已成局，核销码已恢复',
      next: '重新扫码或手输 6 位码',
      order: target.order,
    };
    code.value = '';
    focusInput();
  } catch (err) {
    applyError(err);
  }
}

function onInput(event: Event): void {  const target = event.target as HTMLInputElement;
  code.value = target.value.replace(/\D/g, '').slice(0, 6);
  if (code.value.length === 6) {
    void submit();
  }
}

/* ---------------- 摄像头通道（HTTPS / 支持 BarcodeDetector 时可用） ---------------- */
const cameraOpen = ref(false);
const cameraError = ref('');
const videoRef = ref<HTMLVideoElement | null>(null);
let stream: MediaStream | null = null;
let scanTimer: number | null = null;

function stopCamera(): void {
  if (scanTimer !== null) {
    window.clearInterval(scanTimer);
    scanTimer = null;
  }
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}

async function openCamera(): Promise<void> {
  const detector = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  if (!navigator.mediaDevices?.getUserMedia || !detector) {
    ElMessage.warning('当前环境不支持摄像头扫码，请用扫码枪或手输 6 位码');
    focusInput();
    return;
  }
  cameraOpen.value = true;
  cameraError.value = '';
  await nextTick();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
    });
    if (videoRef.value) {
      videoRef.value.srcObject = stream;
      await videoRef.value.play();
    }
    const BarcodeDetectorCtor = detector as new (options?: { formats?: string[] }) => {
      detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
    };
    const reader = new BarcodeDetectorCtor({ formats: ['qr_code'] });
    scanTimer = window.setInterval(async () => {
      if (!videoRef.value) return;
      try {
        const codes = await reader.detect(videoRef.value);
        const raw = codes[0]?.rawValue ?? '';
        const matched = raw.match(/(\d{6})/);
        if (matched) {
          code.value = matched[1];
          cameraOpen.value = false;
          stopCamera();
          await submit();
        }
      } catch {
        // 单帧识别失败不打断
      }
    }, 500);
  } catch {
    cameraError.value = '无法使用摄像头，请检查权限后改用手输';
  }
}

function closeCamera(): void {
  cameraOpen.value = false;
  stopCamera();
  focusInput();
}

watch(
  () => props.variant,
  () => focusInput(),
);

onMounted(() => {
  if (!isField.value) {
    focusInput();
  }
});

onBeforeUnmount(stopCamera);
</script>

<template>
  <div class="checkin-desk" :class="`checkin-desk--${variant}`">
    <div class="main-col">
      <div class="camera-cta" v-if="isField" @click="openCamera">
        <span class="camera-cta__icon">▣</span>
        <span class="camera-cta__title">摄像头扫码</span>
        <span class="camera-cta__sub">对准玩家核销码，光线不足时改手输</span>
      </div>

      <div class="input-block" :class="{ 'input-block--ok': successFlash, 'input-block--err': errorFlash }">
        <label class="input-label" for="checkin-code">
          {{ isField ? '6 位核销码' : '扫码枪扫描，或输入 6 位核销码' }}
        </label>
        <div class="input-row">
          <input
            id="checkin-code"
            ref="inputRef"
            :value="code"
            class="code-input mono"
            inputmode="numeric"
            maxlength="6"
            autocomplete="off"
            placeholder="扫码枪扫描或输入 6 位码"
            @input="onInput"
            @keydown.enter.prevent="submit"
          />
          <button v-if="!isField" class="ghost-btn" type="button" @click="openCamera">摄像头扫码</button>
          <button v-if="!isField" class="ghost-btn" type="button" @click="focusInput">帮助</button>
        </div>
        <div v-if="isField" class="field-submit">
          <button class="field-cta" type="button" :disabled="loading || submitting" @click="submit">
            {{ loading || submitting ? '核销中…' : '核销' }}
          </button>
        </div>
      </div>

      <div v-if="result" class="result-card" :class="`result--${result.kind}`">
        <div class="result-head">
          <span class="result-title">{{ result.title }}</span>
          <span v-if="result.kind === 'success'" class="result-badge">成功</span>
          <button v-if="result.kind === 'window' && result.canForce" class="force-btn" type="button" @click="forceCheckin">
            补录
          </button>
          <button
            v-if="result.kind === 'duplicate' && isManager && result.order"
            class="force-btn revoke-btn"
            type="button"
            @click="revoke"
          >
            撤销
          </button>
        </div>
        <div class="result-detail">{{ result.detail }}</div>
        <div v-if="result.order" class="result-order">
          <span class="strong">{{ result.order.contactName }}</span>
          <span class="mono">{{ result.order.contactPhoneMasked }}</span>
          <span>{{ result.order.themeName }}</span>
          <span class="mono">{{ timeOf(result.order.slotStartAt) }}</span>
          <span>{{ result.order.seats }} 人</span>
          <span v-if="result.order.paidAmount < result.order.totalAmount" class="amber">
            尾款 ¥{{ ((result.order.totalAmount - result.order.paidAmount) / 100).toFixed(0) }} 未付
          </span>
        </div>
        <div class="result-next">{{ result.next }}</div>
      </div>
      <div v-else class="result-hint">
        <div class="hint-title">支持三种通道</div>
        <div class="hint-line">① 扫码枪：聚焦输入框后直接扫描，回车提交</div>
        <div class="hint-line">② 摄像头：移动端/现场模式可用，权限拒绝可改手输</div>
        <div class="hint-line">③ 手输：输入 6 位数字自动提交，提交中不可重复</div>
      </div>
    </div>

    <aside v-if="!isField" class="side-col">
      <div class="side-title">最近核销</div>
      <div v-if="recent.length" class="recent-list">
        <div v-for="(item, index) in recent" :key="`${item.time}-${index}`" class="recent-row">
          <span class="mono muted">{{ item.time }}</span>
          <span class="recent-name">{{ item.name }}</span>
          <span class="recent-theme">{{ item.theme }}</span>
          <span class="recent-state" :class="{ ok: item.ok }">{{ item.label }}</span>
        </div>
      </div>
      <div v-else class="empty small">暂无核销记录</div>
      <div class="side-title mt">设备与快捷键</div>
      <div class="small muted">扫码枪：就绪（键盘输入）</div>
      <div class="small muted">K 打开核销台 / Esc 清空输入</div>
    </aside>

    <el-dialog v-model="cameraOpen" title="摄像头扫码" width="420px" @closed="stopCamera">
      <div v-if="cameraError" class="camera-error">{{ cameraError }}</div>
      <video v-else ref="videoRef" class="camera-video" muted playsinline />
      <template #footer>
        <el-button @click="closeCamera">改用手输</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.checkin-desk {
  display: grid;
  grid-template-columns: minmax(0, 720px) 360px;
  gap: 20px;
  align-items: start;
}

.checkin-desk--field {
  display: block;
}

.main-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.camera-cta {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 96px;
  border: 1px solid var(--brand-line);
  border-radius: 12px;
  background: var(--brand-tint);
  color: var(--brand);
  cursor: pointer;
}

.camera-cta__icon {
  font-size: 28px;
  line-height: 1;
}

.camera-cta__title {
  font-size: 13px;
  font-weight: 600;
}

.camera-cta__sub {
  color: var(--muted);
  font-size: 11.5px;
}

.input-block {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel-2);
  transition: border-color 0.12s ease;
}

.input-block--ok {
  border-color: var(--green);
}

.input-block--err {
  border-color: var(--red);
}

.input-label {
  display: block;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 11.5px;
}

.input-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.code-input {
  width: 280px;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  color: var(--ink);
  font-size: 20px;
  letter-spacing: 0.18em;
}

.code-input:focus {
  border-color: var(--brand);
  outline: none;
}

.checkin-desk--field .code-input {
  width: 100%;
  height: 56px;
  font-size: 24px;
}

.ghost-btn {
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  color: var(--ink-2);
  font-size: 12px;
  cursor: pointer;
}

.field-submit {
  margin-top: 10px;
}

.field-cta {
  width: 100%;
  height: var(--field-cta);
  border: 0;
  border-radius: 12px;
  background: var(--brand);
  color: var(--on-brand);
  font-size: 15px;
  font-weight: 600;
}

.result-card {
  padding: 12px;
  border: 1px solid var(--line);
  border-left: 4px solid var(--gray);
  border-radius: 8px;
  background: var(--panel-2);
}

.result--success {
  border-left-color: var(--green);
}

.result--duplicate,
.result--window {
  border-left-color: var(--amber);
}

.result--notfound,
.result--slot,
.result--cancelled,
.result--network {
  border-left-color: var(--red);
}

.result-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.result-title {
  font-size: 13px;
  font-weight: 600;
}

.result-badge {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--green-tint);
  color: var(--green);
  font-size: 10px;
}

.force-btn {
  margin-left: auto;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--amber-line);
  border-radius: 6px;
  background: var(--amber-tint);
  color: var(--amber);
  font-size: 11px;
  cursor: pointer;
}

.revoke-btn {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}

.result-detail {
  margin-top: 4px;
  color: var(--ink-2);
  font-size: 12px;
}

.result-order {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
  color: var(--muted);
  font-size: 11.5px;
}

.amber {
  color: var(--amber);
}

.result-next {
  margin-top: 6px;
  color: var(--muted);
  font-size: 11px;
}

.result-hint {
  padding: 12px;
  border: 1px dashed var(--line);
  border-radius: 8px;
  color: var(--muted);
  font-size: 11.5px;
}

.hint-title {
  margin-bottom: 6px;
  color: var(--ink-2);
  font-weight: 600;
}

.hint-line {
  line-height: 1.8;
}

.side-col {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
}

.side-title {
  margin-bottom: 8px;
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
}

.recent-row {
  display: grid;
  grid-template-columns: 38px 46px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 6px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 11.5px;
}

.recent-name,
.recent-theme {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-state {
  color: var(--red);
  font-size: 10.5px;
}

.recent-state.ok {
  color: var(--green);
}

.camera-video {
  width: 100%;
  border-radius: 8px;
  background: #000;
}

.camera-error {
  color: var(--red);
  font-size: 12px;
}

.mt {
  margin-top: 12px;
}

@media (max-width: 1139px) {
  .checkin-desk {
    grid-template-columns: 1fr;
  }

  .side-col {
    display: none;
  }
}
</style>
