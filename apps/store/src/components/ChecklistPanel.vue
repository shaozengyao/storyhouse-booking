<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { ChecklistDetail } from '@/types/domain';

const props = withDefaults(
  defineProps<{
    detail: ChecklistDetail;
    checked: Record<string, boolean>;
    notes: Record<string, string>;
    variant?: 'desktop' | 'field';
    primaryLabel: string;
    primaryDisabled?: boolean;
    reasons?: string[];
    saving?: boolean;
    extra?: string;
  }>(),
  { variant: 'desktop', primaryDisabled: false, reasons: () => [], saving: false, extra: '' },
);

const emit = defineEmits<{ primary: [] }>();

const expanded = ref<Record<string, boolean>>({});
const flashKey = ref('');
const rowRefs = new Map<string, HTMLElement>();

const allItems = computed(() => props.detail.items ?? []);
const done = computed(() => allItems.value.filter((item) => props.checked[item.itemKey]).length);
const total = computed(() => allItems.value.length);
const requiredItems = computed(() => allItems.value.filter((item) => item.required));
const requiredDone = computed(() => requiredItems.value.filter((item) => props.checked[item.itemKey]).length);
const requiredTotal = computed(() => requiredItems.value.length);
const missingRequired = computed(() => requiredItems.value.filter((item) => !props.checked[item.itemKey]));
const percent = computed(() => (total.value ? Math.round((done.value / total.value) * 100) : 0));
const visibleMissing = computed(() => missingRequired.value.slice(0, 3));
const moreMissing = computed(() => Math.max(0, missingRequired.value.length - 3));

function setRowRef(key: string, element: Element | null): void {
  if (element instanceof HTMLElement) {
    rowRefs.set(key, element);
  }
}

async function locate(itemKey: string): Promise<void> {
  expanded.value[itemKey] = false;
  await nextTick();
  rowRefs.get(itemKey)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  flashKey.value = itemKey;
  window.setTimeout(() => {
    if (flashKey.value === itemKey) {
      flashKey.value = '';
    }
  }, 600);
}

function toggleNote(itemKey: string): void {
  expanded.value[itemKey] = !expanded.value[itemKey];
}

function toggleItem(itemKey: string): void {
  props.checked[itemKey] = !props.checked[itemKey];
}
</script>

<template>
  <div class="checklist" :class="`checklist--${variant}`">
    <div class="progress-strip">
      <div class="ring" :style="{ '--p': percent }">
        <span class="ring__value mono">{{ done }}/{{ total }}</span>
      </div>
      <div class="progress-meta">
        <span>必检 {{ requiredDone }}/{{ requiredTotal }}</span>
        <span v-if="extra">{{ extra }}</span>
        <span v-if="detail.status === 'COMPLETED'" class="done-flag">检查已完成</span>
      </div>
    </div>

    <div class="groups">
      <div v-for="group in detail.groups" :key="group.name" class="group">
        <div class="group-head">
          <span class="group-name">{{ group.name }}</span>
          <span class="group-count mono">
            {{ group.items.filter((item) => checked[item.itemKey]).length }}/{{ group.items.length }}
          </span>
        </div>
        <div class="rows">
          <div
            v-for="item in group.items"
            :key="item.itemKey"
            class="row"
            :class="{
              'row--required-missing': item.required && !checked[item.itemKey],
              'row--checked': checked[item.itemKey],
              'row--flash': flashKey === item.itemKey,
            }"
            :ref="(el) => setRowRef(item.itemKey, el as Element | null)"
          >
            <label class="row__main">
              <input
                class="row__box"
                type="checkbox"
                :checked="Boolean(checked[item.itemKey])"
                :aria-label="item.label"
                @change="toggleItem(item.itemKey)"
              />
              <span class="row__label">{{ item.label }}</span>
            </label>
            <span v-if="item.required" class="row__required">必检</span>
            <button
              class="row__note"
              type="button"
              :aria-expanded="Boolean(expanded[item.itemKey])"
              aria-label="备注"
              @click="toggleNote(item.itemKey)"
            >
              ✎
            </button>
            <div v-if="expanded[item.itemKey]" class="row__note-box">
              <input v-model="notes[item.itemKey]" class="note-input" placeholder="备注（选填）" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="missingRequired.length" class="missing-strip" aria-live="polite">
      <span class="missing-strip__text">
        还差 {{ missingRequired.length }} 项（必检）：
        {{ visibleMissing.map((item) => item.label).join('、') }}
        <template v-if="moreMissing"> 等，还有 {{ moreMissing }} 项</template>
      </span>
      <button class="missing-strip__locate" type="button" @click="locate(missingRequired[0].itemKey)">
        定位 →
      </button>
    </div>

    <div v-if="reasons.length" class="guard-reasons">
      <div v-for="reason in reasons" :key="reason" class="guard-reason">{{ reason }}</div>
    </div>

    <div class="cta-bar">
      <button
        class="cta"
        type="button"
        :disabled="primaryDisabled || saving"
        :aria-describedby="missingRequired.length ? 'missing-list' : undefined"
        @click="emit('primary')"
      >
        {{ saving ? '提交中…' : primaryLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.checklist {
  display: flex;
  flex-direction: column;
}

.progress-strip {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 0 10px;
}

.ring {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: conic-gradient(var(--brand) calc(var(--p) * 1%), var(--line-2) 0);
}

.ring::before {
  content: '';
  grid-area: 1 / 1;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: var(--panel);
}

.ring__value {
  z-index: 1;
  grid-area: 1 / 1;
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
}

.progress-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--muted);
  font-size: 11.5px;
}

.done-flag {
  color: var(--brand);
}

.groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 28px;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 600;
}

.group-count {
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
}

.rows {
  border: 1px solid var(--line-2);
  border-radius: 8px;
  overflow: hidden;
}

.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 0 12px;
  border-bottom: 1px solid var(--line-2);
  background: transparent;
}

.row:last-child {
  border-bottom: 0;
}

.row--required-missing {
  border-left: 2px solid var(--amber);
  background: var(--amber-wash);
}

.row--checked {
  background: transparent;
}

.row--flash {
  animation: row-flash 0.6s ease;
}

@keyframes row-flash {
  0%,
  100% {
    box-shadow: none;
  }
  40% {
    box-shadow: inset 0 0 0 2px var(--amber);
  }
}

.row__main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 44px;
  cursor: pointer;
}

.row__box {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  margin: 0;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel-2);
  appearance: none;
  cursor: pointer;
  display: grid;
  place-items: center;
}

.row__box:checked {
  border-color: var(--brand);
  background: var(--brand);
}

.row__box:checked::after {
  content: '✓';
  color: var(--on-brand);
  font-size: 14px;
  font-weight: 700;
}

.row__label {
  overflow: hidden;
  color: var(--ink);
  font-size: 14px;
  line-height: 20px;
  text-overflow: ellipsis;
}

.row__required {
  flex: 0 0 auto;
  color: var(--amber);
  font-size: 10px;
  line-height: 14px;
}

.row__note {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 14px;
  cursor: pointer;
}

.row__note:hover {
  color: var(--brand);
  background: var(--brand-tint);
}

.row__note-box {
  position: absolute;
  right: 8px;
  bottom: -44px;
  left: 12px;
  z-index: 2;
}

.note-input {
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--ink);
  font-size: 13px;
}

.note-input:focus {
  border-color: var(--brand);
  outline: none;
}

.missing-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  margin-top: 10px;
  padding: 6px 10px;
  border: 1px solid var(--amber-line);
  border-radius: 7px;
  background: var(--amber-tint);
  color: var(--amber);
  font-size: 11.5px;
  line-height: 16px;
}

.missing-strip__text {
  flex: 1;
  min-width: 0;
}

.missing-strip__locate {
  flex: 0 0 auto;
  height: 32px;
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: var(--amber);
  font-size: 11.5px;
  cursor: pointer;
}

.guard-reasons {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.guard-reason {
  color: var(--amber);
  font-size: 11.5px;
}

.cta-bar {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.cta {
  flex: 1;
  height: 50px;
  border: 0;
  border-radius: 10px;
  background: var(--brand);
  color: var(--on-brand);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.cta:disabled {
  background: var(--panel-2);
  color: var(--faint);
  cursor: not-allowed;
}

/* ---------- 现场模式尺寸（B0-6-①） ---------- */
.checklist--field .progress-strip {
  padding: 0;
  min-height: 44px;
}

.checklist--field .ring {
  width: 40px;
  height: 40px;
}

.checklist--field .ring::before {
  width: 32px;
  height: 32px;
}

.checklist--field .ring__value {
  font-size: 10px;
}

.checklist--field .progress-meta {
  flex-direction: row;
  gap: 12px;
  font-size: 11.5px;
}

.checklist--field .group-head {
  font-size: 12.5px;
}

.checklist--field .row {
  min-height: var(--field-row);
}

.checklist--field .row__label {
  font-size: 14px;
}

.checklist--field .row__note {
  width: 44px;
  height: 44px;
}

.checklist--field .missing-strip {
  position: sticky;
  bottom: 88px;
  z-index: 19;
  margin-top: 8px;
}

.checklist--field .note-input {
  height: 48px;
}

.checklist--field .cta-bar {
  position: sticky;
  bottom: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  min-height: 72px;
  margin: 0 -16px;
  padding: 8px 16px calc(8px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--line);
  background: var(--panel);
}

.checklist--field .cta {
  height: var(--field-cta);
  border-radius: 12px;
  font-size: 15px;
}
</style>
