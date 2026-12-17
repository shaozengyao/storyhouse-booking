<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowLeft, Refresh } from '@element-plus/icons-vue';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformAccountApi } from '@/api/platform-config';
import { platformTicketApi } from '@/api/platform-tickets';
import type { PlatformAccountItem, TicketDetail } from '@/types/platform';
import { money, stamp } from '@/utils/format';

const route = useRoute();
const router = useRouter();

const loading = ref(false);
const submitting = ref(false);
const error = ref('');
const detail = ref<TicketDetail | null>(null);
const assignees = ref<PlatformAccountItem[]>([]);

const ticketId = computed(() => String(route.params.ticketId ?? ''));

const typeLabels: Record<string, string> = {
  REFUND_FAIL: '退款异常',
  SUPPORT: '支持',
  INSPECTION: '巡检',
  CONSISTENCY: '一致性',
  THEME_REVIEW: '主题审核',
};

const actionLabels: Record<string, string> = {
  NOTE: '备注',
  ASSIGN: '指派',
  CLOSE: '关闭',
  RETRY_REFUND: '退款重试',
  MANUAL_TRANSFER: '人工转账',
  NOTIFY: '通知',
};

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    detail.value = await platformTicketApi.detail(ticketId.value);
  } catch {
    error.value = '工单加载失败';
  } finally {
    loading.value = false;
  }
}

// ---------------- 指派 ----------------
const assignOpen = ref(false);
const assignForm = reactive({ assigneeOpsUserId: '', note: '' });

async function openAssign(): Promise<void> {
  if (!assignees.value.length) {
    try {
      const result = await platformAccountApi.list({ status: 'ACTIVE', pageSize: 100 });
      assignees.value = result.list;
    } catch {
      assignees.value = [];
    }
  }
  assignForm.assigneeOpsUserId = detail.value?.assigneeOpsUserId ?? '';
  assignForm.note = '';
  assignOpen.value = true;
}

async function submitAssign(): Promise<void> {
  if (!assignForm.assigneeOpsUserId) {
    ElMessage.warning('请选择负责人');
    return;
  }
  submitting.value = true;
  try {
    await platformTicketApi.assign(ticketId.value, {
      assigneeOpsUserId: assignForm.assigneeOpsUserId,
      note: assignForm.note.trim() || undefined,
    });
    ElMessage.success('已指派');
    assignOpen.value = false;
    await load();
  } finally {
    submitting.value = false;
  }
}

// ---------------- 关闭 ----------------
const closeOpen = ref(false);
const closeNote = ref('');
const closeError = computed(() => {
  const value = closeNote.value.trim();
  if (!value) return '请填写关闭结论';
  if (value.length < 5) return '结论至少 5 个字';
  if (value.length > 300) return '结论最多 300 个字';
  return '';
});

function openClose(): void {
  closeNote.value = '';
  closeOpen.value = true;
}

async function submitClose(): Promise<void> {
  if (closeError.value) {
    return;
  }
  submitting.value = true;
  try {
    await platformTicketApi.close(ticketId.value, { closeNote: closeNote.value.trim() }, newIdempotencyKey());
    ElMessage.success('工单已关闭');
    closeOpen.value = false;
    await load();
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <el-button link size="small" :icon="ArrowLeft" @click="router.push({ name: 'platform-tickets' })">
          返回工单列表
        </el-button>
        <div class="page-title">{{ detail?.subject ?? '工单详情' }}</div>
        <div v-if="detail" class="page-sub">
          <span class="mono">{{ detail.ticketNo }}</span> · {{ typeLabels[detail.type] ?? detail.type }} ·
          {{ detail.shopName ?? '平台级' }}
        </div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <template v-if="detail?.canOperate">
          <el-button size="small" :loading="submitting" @click="openAssign">指派</el-button>
          <el-button type="primary" size="small" :loading="submitting" @click="openClose">关闭工单</el-button>
        </template>
      </div>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div v-else-if="detail" class="detail-grid">
      <div class="col">
        <div class="card">
          <div class="card-head">
            <h3>工单信息</h3>
            <el-tag size="small" :type="detail.canOperate ? 'warning' : 'info'">
              {{ detail.canOperate ? '处理中' : '已关闭' }}
            </el-tag>
          </div>
          <dl class="kv">
            <dt>优先级</dt>
            <dd>{{ detail.priority }}</dd>
            <dt>SLA 截止</dt>
            <dd :class="['mono', { overdue: detail.slaBreached }]">
              {{ stamp(detail.slaDueAt) }}{{ detail.slaBreached ? '（已超时）' : '' }}
            </dd>
            <dt>负责人</dt>
            <dd>{{ detail.assigneeName ?? '未指派' }}</dd>
            <dt>门店</dt>
            <dd>{{ detail.shopName ?? '平台级' }}</dd>
            <dt>订单 / 退款</dt>
            <dd class="mono">{{ detail.orderId ?? '—' }} / {{ detail.refundId ?? '—' }}</dd>
            <dt>金额</dt>
            <dd class="mono">{{ detail.amountFen === null ? '—' : money(detail.amountFen) }}</dd>
            <dt>玩家手机</dt>
            <dd class="mono">{{ detail.playerPhoneMasked ?? '—' }}</dd>
            <dt>创建时间</dt>
            <dd class="mono">{{ stamp(detail.createdAt) }}</dd>
            <dt>关闭时间</dt>
            <dd class="mono">{{ stamp(detail.closedAt) }}</dd>
            <dt>关闭结论</dt>
            <dd>{{ detail.closeNote ?? '—' }}</dd>
          </dl>
          <div v-if="detail.description" class="desc">{{ detail.description }}</div>
        </div>
      </div>

      <div class="col">
        <div class="card">
          <div class="card-head">
            <h3>处理时间线</h3>
            <span class="small muted">{{ detail.actions.length }} 条</span>
          </div>
          <div class="timeline">
            <div v-for="action in detail.actions" :key="action.id" class="tl-item">
              <span class="tl-dot" />
              <div class="tl-body">
                <div class="tl-head">
                  <span class="strong">{{ actionLabels[action.action] ?? action.action }}</span>
                  <span class="mono small muted">{{ stamp(action.createdAt) }}</span>
                </div>
                <div class="small muted">
                  {{ action.operatorName ?? action.operatorType }}
                  <span v-if="action.afterStatus"> · 状态 → {{ action.afterStatus }}</span>
                </div>
                <div v-if="action.content" class="tl-content">{{ action.content }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <el-dialog v-model="assignOpen" title="指派工单" width="420px" :close-on-click-modal="false">
      <el-form label-width="76px" size="small">
        <el-form-item label="负责人" required>
          <el-select v-model="assignForm.assigneeOpsUserId" placeholder="选择平台账号" class="full">
            <el-option
              v-for="account in assignees"
              :key="account.opsUserId"
              :label="`${account.name}（${account.roleName ?? account.roleCode}）`"
              :value="account.opsUserId"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="指派备注">
          <el-input v-model="assignForm.note" type="textarea" :rows="2" maxlength="500" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="assignOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" @click="submitAssign">确认指派</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="closeOpen" title="关闭工单" width="440px" :close-on-click-modal="false">
      <el-input
        v-model="closeNote"
        type="textarea"
        :rows="4"
        maxlength="300"
        show-word-limit
        placeholder="请填写关闭结论（5-300 字），关闭后不可再改，只能新建关联单"
      />
      <div v-if="closeNote" :class="['hint', { bad: closeError }]">{{ closeError || '结论长度合规' }}</div>
      <template #footer>
        <el-button size="small" @click="closeOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" :disabled="Boolean(closeError)" @click="submitClose">
          确认关闭
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.head-actions {
  display: flex;
  gap: 8px;
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}

.col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.kv {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 7px 10px;
  margin: 0;
  font-size: 12.5px;
}

.kv dt {
  color: var(--muted);
}

.kv dd {
  margin: 0;
  color: var(--ink-2);
  word-break: break-all;
}

.overdue {
  color: var(--red);
  font-weight: 600;
}

.desc {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.state-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--red-line);
  border-radius: 7px;
  background: var(--red-tint);
  color: var(--red);
  font-size: 11.5px;
}

.timeline {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tl-item {
  display: flex;
  gap: 8px;
}

.tl-dot {
  width: 7px;
  height: 7px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--brand);
  box-shadow: 0 0 0 3px var(--brand-tint);
  flex-shrink: 0;
}

.tl-body {
  flex: 1;
  min-width: 0;
}

.tl-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.tl-content {
  margin-top: 3px;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-all;
}

.hint {
  margin-top: 8px;
  color: var(--green);
  font-size: 11.5px;
}

.hint.bad {
  color: var(--red);
}

.full {
  width: 100%;
}

@media (max-width: 1100px) {
  .detail-grid {
    grid-template-columns: 1fr;
  }
}
</style>
