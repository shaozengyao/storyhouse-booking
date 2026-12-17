<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { platformTemplateApi } from '@/api/platform-config';
import type { TemplateItem } from '@/types/platform';
import { stamp } from '@/utils/format';

const loading = ref(false);
const error = ref('');
const list = ref<TemplateItem[]>([]);
const total = ref(0);

const filters = reactive({
  sceneCode: '',
  channel: '',
  audience: '',
  status: '',
  page: 1,
  pageSize: 20,
});

const channelOptions = [
  { value: 'MINI_SUBSCRIBE', label: '订阅消息' },
  { value: 'SMS', label: '短信' },
  { value: 'INBOX', label: '站内信' },
  { value: 'WECOM', label: '企微' },
];

const statusOptions = [
  { value: 'ACTIVE', label: '启用' },
  { value: 'PENDING_REVIEW', label: '待审' },
  { value: 'DRAFT', label: '草稿' },
  { value: 'OFFLINE', label: '已下线' },
  { value: 'ALL', label: '全部' },
];

const audienceLabels: Record<string, string> = {
  PLAYER: '玩家',
  STAFF: '员工',
  SHOP: '门店',
  OPS: '平台',
};

function statusMeta(status: string): { label: string; type: 'success' | 'warning' | 'info' | 'danger' } {
  if (status === 'ACTIVE') return { label: '启用', type: 'success' };
  if (status === 'PENDING_REVIEW') return { label: '待审', type: 'warning' };
  if (status === 'DRAFT') return { label: '草稿', type: 'info' };
  if (status === 'OFFLINE') return { label: '已下线', type: 'danger' };
  return { label: status, type: 'info' };
}

const hasFilter = computed(() => Boolean(filters.sceneCode || filters.channel || filters.audience || filters.status));

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await platformTemplateApi.list({
      sceneCode: filters.sceneCode.trim() || undefined,
      channel: filters.channel || undefined,
      audience: filters.audience || undefined,
      status: filters.status || undefined,
      page: filters.page,
      pageSize: filters.pageSize,
    });
    list.value = result.list;
    total.value = result.total;
  } catch {
    error.value = '刷新失败，已保留上次数据';
  } finally {
    loading.value = false;
  }
}

function reset(): void {
  filters.sceneCode = '';
  filters.channel = '';
  filters.audience = '';
  filters.status = '';
  filters.page = 1;
  void load();
}

// ---------------- 版本编辑 ----------------

const editorOpen = ref(false);
const submitting = ref(false);
const current = ref<TemplateItem | null>(null);
const draft = reactive({ title: '', content: '', smsContent: '', variables: '' });

function openEditor(row: TemplateItem): void {
  current.value = row;
  draft.title = row.title;
  draft.content = row.content;
  draft.smsContent = row.smsContent ?? '';
  draft.variables = (row.variables ?? []).join(', ');
  editorOpen.value = true;
}

const draftError = computed(() => {
  if (draft.title.trim().length < 2) return '标题至少 2 个字';
  if (draft.content.trim().length < 2) return '正文至少 2 个字';
  if (current.value?.channel === 'SMS' && !draft.smsContent.trim()) return 'SMS 渠道必须填写短信兜底文案';
  return '';
});

async function saveDraft(): Promise<void> {
  if (!current.value || draftError.value) {
    return;
  }
  submitting.value = true;
  try {
    const result = await platformTemplateApi.createVersion(current.value.code, {
      title: draft.title.trim(),
      content: draft.content.trim(),
      smsContent: draft.smsContent.trim() || undefined,
      variables: draft.variables
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    });
    ElMessage.success(`已生成 v${result.version}（待审），审核通过后发布`);
    editorOpen.value = false;
    await load();
  } finally {
    submitting.value = false;
  }
}

async function publish(row: TemplateItem): Promise<void> {
  submitting.value = true;
  try {
    await platformTemplateApi.publish(row.code, row.version);
    ElMessage.success(`已发布 v${row.version}`);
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
        <div class="page-title">消息模板</div>
        <div class="page-sub">编辑即生成新版本 · 未过审不得启用 · 版本切换写审计</div>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
    </div>

    <div class="filter-bar">
      <el-input v-model="filters.sceneCode" size="small" clearable placeholder="场景码 N-xx" class="w-scene" @keyup.enter="load" />
      <el-select v-model="filters.channel" size="small" clearable placeholder="渠道" class="w-channel" @change="load">
        <el-option v-for="item in channelOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-select v-model="filters.audience" size="small" clearable placeholder="受众" class="w-audience" @change="load">
        <el-option v-for="(label, key) in audienceLabels" :key="key" :label="label" :value="key" />
      </el-select>
      <el-select v-model="filters.status" size="small" clearable placeholder="状态" class="w-status" @change="load">
        <el-option v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-button v-if="hasFilter" size="small" text @click="reset">重置</el-button>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 条</span>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="table-wrap">
      <el-table v-loading="loading" :data="list" size="small" row-key="code" empty-text="暂无模板">
        <el-table-column label="场景" min-width="160" fixed>
          <template #default="{ row }">
            <div class="strong">{{ row.sceneName ?? '场景码无名称' }}</div>
            <div class="mono small muted">{{ row.sceneCode }} · {{ row.code }}</div>
          </template>
        </el-table-column>
        <el-table-column label="渠道" width="96">
          <template #default="{ row }">
            {{ channelOptions.find((item) => item.value === row.channel)?.label ?? row.channel }}
          </template>
        </el-table-column>
        <el-table-column label="受众" width="76">
          <template #default="{ row }">{{ audienceLabels[row.audience] ?? row.audience }}</template>
        </el-table-column>
        <el-table-column label="标题" min-width="160">
          <template #default="{ row }"><span class="small">{{ row.title }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="88">
          <template #default="{ row }">
            <el-tag size="small" :type="statusMeta(row.status).type">{{ statusMeta(row.status).label }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="版本" width="70">
          <template #default="{ row }"><span class="mono small">v{{ row.version }}</span></template>
        </el-table-column>
        <el-table-column label="过审时间" width="140">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.reviewedAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEditor(row as TemplateItem)">编辑</el-button>
            <el-button
              v-if="row.status === 'PENDING_REVIEW'"
              link
              type="success"
              size="small"
              :loading="submitting"
              @click="publish(row as TemplateItem)"
            >
              发布
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!loading && !list.length && !error" class="empty">
      <div>暂无模板。若整表为空，说明 seed 未导入（notification_template）。</div>
    </div>

    <div v-if="total > filters.pageSize" class="pager">
      <el-pagination
        v-model:current-page="filters.page"
        v-model:page-size="filters.pageSize"
        layout="prev, pager, next"
        :total="total"
        @current-change="load"
      />
    </div>

    <el-drawer v-model="editorOpen" :title="`编辑模板 · ${current?.code ?? ''}`" size="460px" :close-on-click-modal="false">
      <el-form label-width="86px" size="small">
        <el-form-item label="标题">
          <el-input v-model="draft.title" maxlength="60" show-word-limit />
        </el-form-item>
        <el-form-item label="正文">
          <el-input v-model="draft.content" type="textarea" :rows="4" maxlength="500" show-word-limit />
        </el-form-item>
        <el-form-item label="短信兜底">
          <el-input
            v-model="draft.smsContent"
            type="textarea"
            :rows="2"
            maxlength="140"
            show-word-limit
            :placeholder="current?.channel === 'SMS' ? 'SMS 渠道必填' : '非 SMS 渠道选填'"
          />
        </el-form-item>
        <el-form-item label="变量白名单">
          <el-input v-model="draft.variables" placeholder="逗号分隔，如 shopName, slotTime" />
        </el-form-item>
      </el-form>
      <div v-if="draftError" class="hint bad">{{ draftError }}</div>
      <div v-else class="hint">保存后生成 v{{ (current?.version ?? 0) + 1 }}，状态为待审；发布后才生效。</div>
      <template #footer>
        <el-button size="small" @click="editorOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" :disabled="Boolean(draftError)" @click="saveDraft">
          保存为新版本
        </el-button>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.w-scene {
  width: 130px;
}

.w-channel {
  width: 124px;
}

.w-audience {
  width: 110px;
}

.w-status {
  width: 110px;
}

.table-wrap {
  overflow-x: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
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

.pager {
  display: flex;
  justify-content: flex-end;
}

.hint {
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

.hint.bad {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}
</style>
