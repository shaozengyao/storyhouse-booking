<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Refresh, Tickets } from '@element-plus/icons-vue';
import { opsReviewApi, type ReviewDetail } from '@/api/reviews';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformTicketApi } from '@/api/platform-tickets';
import { money } from '@/utils/format';

const route = useRoute();
const router = useRouter();

/** 迁壳：同一页面同时挂在 /ops/reviews/:id 与 /platform/reviews/:id */
const isPlatformShell = computed(() => route.path.startsWith('/platform'));
const backRouteName = computed(() => (isPlatformShell.value ? 'platform-reviews' : 'ops-reviews'));

/** 驳回原因快捷模板（brief §6.2 增量 3）：减少自由文本，口径统一 */
const rejectTemplates = [
  '主题名称与实际内容不符',
  '价格/定金与公示口径不一致',
  '缺少必要资质或备案信息',
  '图文描述含夸大或违规表述',
];

const loading = ref(false);
const submitting = ref(false);
const detail = ref<ReviewDetail | null>(null);
const loadError = ref('');

const rejectOpen = ref(false);
const rejectReason = ref('');
const takeDownOpen = ref(false);
const takeDownReason = ref('');

const rejectError = computed(() => {
  const value = rejectReason.value.trim();
  if (!value) return '请填写驳回原因';
  if (value.length < 5) return '驳回原因至少 5 个字';
  if (value.length > 200) return '驳回原因最多 200 个字';
  return '';
});

const takeDownError = computed(() => {
  const value = takeDownReason.value.trim();
  if (!value) return '请填写下线原因';
  if (value.length < 5) return '下线原因至少 5 个字';
  if (value.length > 200) return '下线原因最多 200 个字';
  return '';
});

const fieldGroups = [
  {
    title: '基础信息',
    fields: [
      { key: 'name', label: '主题名' },
      { key: 'type', label: '类型' },
      { key: 'durationMin', label: '时长' },
      { key: 'bufferMin', label: '复位缓冲' },
    ],
  },
  {
    title: '人数与价格',
    fields: [
      { key: 'minPlayers', label: '最少人数' },
      { key: 'maxPlayers', label: '最多人数' },
      { key: 'ageMin', label: '适龄下限' },
      { key: 'pricePackage', label: '包场价' },
      { key: 'priceSeat', label: '人均价' },
      { key: 'depositType', label: '定金类型' },
      { key: 'depositValue', label: '定金值' },
    ],
  },
  {
    title: '内容与合规',
    fields: [
      { key: 'description', label: '简介' },
      { key: 'sellingPoints', label: '卖点' },
      { key: 'ageNotice', label: '适龄提示' },
      { key: 'horrorLevel', label: '恐怖度' },
      { key: 'difficultyLevel', label: '难度' },
      { key: 'filingStatus', label: '备案状态' },
      { key: 'filingNo', label: '备案编号' },
    ],
  },
] as const;

const themeTypeLabels: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: 'NPC 互动馆',
};

const reviewStatusLabels: Record<string, string> = {
  DRAFT: '草稿',
  PENDING: '待审',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  TAKEN_DOWN: '已下线',
};

function isChanged(key: string): boolean {
  return Boolean(detail.value?.diffFields.includes(key));
}

function displayValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (key === 'pricePackage' || key === 'priceSeat') {
    return money(Number(value));
  }
  if (key === 'type') {
    return themeTypeLabels[String(value)] ?? String(value);
  }
  if (key === 'sellingPoints') {
    return Array.isArray(value) ? value.join(' / ') || '—' : String(value);
  }
  if (key === 'depositType') {
    return value === 'RATE' ? '比例' : '固定金额';
  }
  if (key === 'depositValue') {
    const type = detail.value?.current.depositType;
    return type === 'RATE' ? `${Math.round(Number(value) * 100)}%` : money(Number(value));
  }
  if (key === 'durationMin' || key === 'bufferMin') {
    return `${value} 分钟`;
  }
  if (key === 'ageMin') {
    return Number(value) === 0 ? '不限' : `${value}+`;
  }
  if (key === 'filingStatus') {
    return value === 'FILED' ? '已备案' : value === 'PENDING' ? '备案中' : '未备案';
  }
  return String(value);
}

function snapshotValue(key: string): unknown {
  const snapshot = detail.value?.snapshot as Record<string, unknown> | null | undefined;
  return snapshot ? snapshot[key] : detail.value?.current[key as keyof typeof detail.value.current];
}

function currentValue(key: string): unknown {
  return detail.value?.current[key as keyof typeof detail.value.current];
}

function riskMeta(level: string): { label: string; className: string } {
  if (level === 'LOW') return { label: '低风险', className: 'risk-low' };
  if (level === 'MEDIUM') return { label: '中风险', className: 'risk-mid' };
  if (level === 'HIGH') return { label: '高风险', className: 'risk-high' };
  return { label: '未预检', className: 'risk-unknown' };
}

function statusMeta(status: string): { label: string; type: 'success' | 'warning' | 'danger' | 'info' } {
  if (status === 'APPROVED') return { label: '已通过', type: 'success' };
  if (status === 'REJECTED') return { label: '已驳回', type: 'danger' };
  if (status === 'TAKEN_DOWN') return { label: '已下线', type: 'info' };
  return { label: '待审', type: 'warning' };
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    detail.value = await opsReviewApi.detail(String(route.params.reviewId));
  } catch {
    loadError.value = '加载失败，重试';
    detail.value = null;
  } finally {
    loading.value = false;
  }
}

async function approve(): Promise<void> {
  if (!detail.value) return;
  try {
    await ElMessageBox.confirm(
      `确认通过《${detail.value.theme.name}》？通过后玩家端将在 5 分钟内可见。`,
      '审核通过',
      { confirmButtonText: '通过', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await opsReviewApi.decide(detail.value.reviewId, { decision: 'APPROVE' });
    ElMessage.success('已通过，玩家端将展示该主题');
    await load();
  } catch {
    await load();
  } finally {
    submitting.value = false;
  }
}

async function approveWithNote(): Promise<void> {
  if (!detail.value) return;
  let note = '';
  try {
    const result = await ElMessageBox.prompt('备注将写入审核记录与审计日志（可留空）', '通过并备注', {
      inputPlaceholder: '例如：资料齐全，通过',
      confirmButtonText: '通过',
      cancelButtonText: '取消',
    });
    note = String(result.value ?? '').trim();
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await opsReviewApi.decide(detail.value.reviewId, { decision: 'APPROVE', note: note || undefined });
    ElMessage.success('已通过并记录备注');
    await load();
  } catch {
    await load();
  } finally {
    submitting.value = false;
  }
}

async function submitReject(): Promise<void> {
  if (!detail.value || rejectError.value) return;
  submitting.value = true;
  try {
    await opsReviewApi.decide(detail.value.reviewId, {
      decision: 'REJECT',
      rejectReason: rejectReason.value.trim(),
    });
    rejectOpen.value = false;
    rejectReason.value = '';
    ElMessage.success('已驳回，门店可修改后重新提交');
    await load();
  } catch {
    await load();
  } finally {
    submitting.value = false;
  }
}

async function submitTakeDown(): Promise<void> {
  if (!detail.value || takeDownError.value) return;
  submitting.value = true;
  try {
    const result = await opsReviewApi.takeDown(
      detail.value.theme.id,
      takeDownReason.value.trim(),
    );
    takeDownOpen.value = false;
    takeDownReason.value = '';
    ElMessage.success(
      `已下线，玩家端不再展示；已确认/进行中场次不受影响（受影响未开场场次 ${result.affectedSlotCount} 个）`,
    );
    await load();
  } catch {
    await load();
  } finally {
    submitting.value = false;
  }
}

function goBack(): void {
  void router.push({ name: backRouteName.value });
}

/** 一键建单：把当前审核上下文带进工单，减少二次填写（brief §6.2 增量 5） */
async function createTicket(): Promise<void> {
  if (!detail.value) return;
  const theme = detail.value.theme;
  try {
    const created = await platformTicketApi.create(
      {
        type: 'THEME_REVIEW',
        shopId: detail.value.shop.id,
        themeId: theme.id,
        subject: `[审核] ${theme.name} 需跟进处理`,
        description: `审核单 #${detail.value.submitNo}（reviewId ${detail.value.reviewId}）关联主题 ${theme.id}。风险等级：${detail.value.riskLevel}。`,
        priority: detail.value.riskLevel === 'HIGH' ? 'P1' : 'P2',
      },
      newIdempotencyKey(),
    );
    ElMessage.success(`已建工单 ${created.ticketNo}`);
  } catch {
    // 拦截器已提示
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="detail-head">
      <div class="head-left">
        <el-button text size="small" :icon="ArrowLeft" @click="goBack">返回列表</el-button>
        <div v-if="detail" class="head-title">
          <div class="page-title">{{ detail.theme.name }}</div>
          <div class="page-sub">
            {{ detail.shop.name }} · 提交 #{{ detail.submitNo }} ·
            {{ detail.submittedAt.replace('T', ' ').slice(0, 16) }}
          </div>
        </div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button
          v-if="detail && isPlatformShell"
          size="small"
          :icon="Tickets"
          :loading="submitting"
          @click="createTicket"
        >
          建工单
        </el-button>
        <el-button
          v-if="detail && detail.theme.reviewStatus === 'APPROVED'"
          size="small"
          type="danger"
          plain
          @click="takeDownOpen = true"
        >
          下线主题
        </el-button>
      </div>
    </div>

    <div v-if="loadError" class="state-box">
      <span>{{ loadError }}</span>
      <el-button size="small" @click="load">重试</el-button>
    </div>

    <template v-else-if="detail">
      <div class="meta-strip">
        <el-tag size="small" :type="statusMeta(detail.status).type">
          {{ statusMeta(detail.status).label }}
        </el-tag>
        <span class="risk-pill" :class="riskMeta(detail.ai?.riskLevel ?? detail.riskLevel).className">
          {{ riskMeta(detail.ai?.riskLevel ?? detail.riskLevel).label }}
        </span>
        <span class="small muted">主题状态：{{ reviewStatusLabels[detail.theme.reviewStatus] ?? detail.theme.reviewStatus }}</span>
        <span class="small muted">提交人：{{ detail.submittedBy ?? '—' }}</span>
        <span v-if="detail.reviewedAt" class="small muted">
          审核时间：{{ detail.reviewedAt.replace('T', ' ').slice(0, 16) }}
          <template v-if="detail.reviewerName"> · {{ detail.reviewerName }}</template>
        </span>
        <div class="spacer" />
        <span v-if="!detail.canDecide" class="readonly-hint">该提交已处理，仅可查看</span>
      </div>

      <div v-if="detail.rejectReason" class="reject-banner">
        审核未通过：{{ detail.rejectReason }}；门店修改后可重新提交
      </div>
      <div v-else-if="detail.reviewNote" class="note-banner">审核备注：{{ detail.reviewNote }}</div>

      <div class="detail-grid">
        <section class="pane">
          <div class="pane-head">
            <h3>提交快照</h3>
            <span v-if="detail.diffFields.length" class="small muted">
              {{ detail.diffFields.length }} 个字段已变更
            </span>
            <span v-else class="small muted">与当前值一致</span>
          </div>

          <div v-for="group in fieldGroups" :key="group.title" class="field-group">
            <div class="group-title">{{ group.title }}</div>
            <div
              v-for="field in group.fields"
              :key="field.key"
              class="field-row"
              :class="{ changed: isChanged(field.key) }"
            >
              <div class="field-label">{{ field.label }}</div>
              <div class="field-value">
                <div class="snapshot-value">{{ displayValue(field.key, snapshotValue(field.key)) }}</div>
                <div v-if="isChanged(field.key)" class="current-value">
                  当前：{{ displayValue(field.key, currentValue(field.key)) }}
                  <span class="changed-badge">已变更</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside class="pane ai-pane">
          <div class="pane-head">
            <h3>AI-08 合规预检</h3>
            <span v-if="detail.ai?.checkedAt" class="small muted">
              {{ detail.ai.checkedAt.replace('T', ' ').slice(0, 16) }}
            </span>
          </div>

          <div v-if="!detail.ai" class="ai-empty">未做预检</div>
          <template v-else>
            <div class="ai-summary" :class="riskMeta(detail.ai.riskLevel).className">
              <div class="strong">{{ riskMeta(detail.ai.riskLevel).label }}</div>
              <div class="small">
                命中 {{ detail.ai.hits.length }} 项 · 预检结果仅辅助人工判断
              </div>
            </div>
            <div v-if="!detail.ai.hits.length" class="ai-empty">未命中风险项</div>
            <div v-for="(hit, index) in detail.ai.hits" :key="`${hit.type}-${index}`" class="hit-card">
              <div class="hit-head">
                <span class="strong">{{ hit.type }}</span>
                <el-tag size="small" :type="hit.level === 'HIGH' ? 'danger' : 'warning'">
                  {{ hit.level }}
                </el-tag>
              </div>
              <div class="hit-snippet">「{{ hit.snippet }}」</div>
              <div class="small muted">建议：{{ hit.suggestion }}</div>
            </div>
          </template>
          <div class="hint-bar ai-hint">Q-07 未定：AI-08 仅警告，不阻断提交；人工结论优先。</div>
        </aside>
      </div>

      <div class="action-bar">
        <span class="small muted">
          通过后玩家端 5 分钟内可见；驳回原因必填 5-200 字。
        </span>
        <div class="spacer" />
        <el-button size="small" :disabled="!detail.canDecide" @click="rejectOpen = true">驳回</el-button>
        <el-button size="small" :disabled="!detail.canDecide" @click="approveWithNote">通过并备注</el-button>
        <el-button
          type="primary"
          size="small"
          :disabled="!detail.canDecide"
          :loading="submitting"
          @click="approve"
        >
          通过
        </el-button>
      </div>
    </template>

    <el-dialog v-model="rejectOpen" title="驳回主题" width="460px" destroy-on-close>
      <div class="small muted">驳回后玩家端不可见，门店可修改后重新提交。</div>
      <div class="reason-chips">
        <el-tag
          v-for="template in rejectTemplates"
          :key="template"
          size="small"
          class="reason-chip"
          @click="rejectReason = template"
        >
          {{ template }}
        </el-tag>
      </div>
      <el-input
        v-model="rejectReason"
        type="textarea"
        :rows="4"
        maxlength="200"
        show-word-limit
        placeholder="请填写驳回原因（5-200 字）"
        class="dialog-input"
      />
      <div v-if="rejectReason && rejectError" class="form-error">{{ rejectError }}</div>
      <template #footer>
        <el-button size="small" @click="rejectOpen = false">取消</el-button>
        <el-button
          type="danger"
          size="small"
          :loading="submitting"
          :disabled="Boolean(rejectError)"
          @click="submitReject"
        >
          确认驳回
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="takeDownOpen" title="下线主题" width="460px" destroy-on-close>
      <div class="small muted">
        下线后玩家端立即不可见；已确认与进行中的场次不会自动取消，请门店自行通知。
      </div>
      <el-input
        v-model="takeDownReason"
        type="textarea"
        :rows="4"
        maxlength="200"
        show-word-limit
        placeholder="请填写下线原因（5-200 字）"
        class="dialog-input"
      />
      <div v-if="takeDownReason && takeDownError" class="form-error">{{ takeDownError }}</div>
      <template #footer>
        <el-button size="small" @click="takeDownOpen = false">取消</el-button>
        <el-button
          type="danger"
          size="small"
          :loading="submitting"
          :disabled="Boolean(takeDownError)"
          @click="submitTakeDown"
        >
          确认下线
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.head-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}

.reason-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 8px 0;
}

.reason-chip {
  cursor: pointer;
}

.reason-chip:hover {
  color: var(--brand);
  border-color: var(--brand-line);
}

.detail-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.head-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.head-title .page-title {
  margin-top: 2px;
}

.meta-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}

.readonly-hint {
  color: var(--amber);
  font-size: 11px;
}

.reject-banner {
  padding: 8px 10px;
  border: 1px solid var(--red-line);
  border-radius: 8px;
  background: var(--red-tint);
  color: var(--red);
  font-size: 12px;
  line-height: 1.6;
}

.note-banner {
  padding: 8px 10px;
  border: 1px solid var(--amber-line);
  border-radius: 8px;
  background: var(--amber-tint);
  color: var(--amber);
  font-size: 12px;
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(260px, 0.9fr);
  gap: 10px;
  align-items: start;
}

.pane {
  padding: 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line-2);
}

.pane-head h3 {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}

.field-group {
  margin-top: 10px;
}

.group-title {
  margin-bottom: 4px;
  color: var(--faint);
  font-size: 10px;
  letter-spacing: 0.8px;
  text-transform: uppercase;
}

.field-row {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 8px;
  padding: 5px 6px;
  border-radius: 5px;
  border-left: 2px solid transparent;
  font-size: 12px;
  line-height: 1.6;
}

.field-row.changed {
  border-left-color: var(--amber);
  background: var(--amber-tint);
}

.field-label {
  color: var(--muted);
}

.field-value {
  min-width: 0;
  color: var(--ink-2);
  word-break: break-word;
  white-space: pre-wrap;
}

.current-value {
  margin-top: 2px;
  color: var(--muted);
  font-size: 11px;
}

.changed-badge {
  margin-left: 6px;
  padding: 0 5px;
  border: 1px solid var(--amber-line);
  border-radius: 99px;
  color: var(--amber);
  font-size: 10px;
}

.ai-pane {
  position: sticky;
  top: 64px;
}

.ai-summary {
  margin-top: 10px;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel-2);
}

.ai-summary.risk-low {
  border-color: var(--green-line);
  background: var(--green-tint);
  color: var(--green);
}

.ai-summary.risk-mid {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.ai-summary.risk-high {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}

.ai-summary.risk-unknown {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.hit-card {
  margin-top: 8px;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel-2);
}

.hit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hit-snippet {
  margin-top: 5px;
  color: var(--ink-2);
  font-size: 12px;
}

.ai-empty {
  padding: 26px 0;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.ai-hint {
  margin-top: 10px;
}

.risk-pill {
  display: inline-block;
  padding: 1px 8px;
  border: 1px solid transparent;
  border-radius: 99px;
  font-size: 10.5px;
}

.risk-low {
  border-color: var(--green-line);
  background: var(--green-tint);
  color: var(--green);
}

.risk-mid {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.risk-high {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}

.risk-unknown {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.action-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--panel) 94%, transparent);
  border: 1px solid var(--line);
  border-radius: 8px;
  backdrop-filter: blur(6px);
}

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 42px 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
}

.dialog-input {
  margin-top: 10px;
}

.form-error {
  margin-top: 6px;
  color: var(--red);
  font-size: 11.5px;
}

@media (max-width: 900px) {
  .detail-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .ai-pane {
    position: static;
  }
}

@media (max-width: 460px) {
  .field-row {
    grid-template-columns: 82px minmax(0, 1fr);
  }

  .action-bar {
    flex-wrap: wrap;
  }

  .action-bar .el-button {
    flex: 1;
  }
}
</style>
