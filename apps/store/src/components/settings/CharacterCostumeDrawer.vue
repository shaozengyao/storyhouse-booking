<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { shopsApi, type CharacterInput } from '@/api/shops';
import MediaThumb from './MediaThumb.vue';

/**
 * B2.6 角色与服装：挂在主题编辑抽屉内，全量保存。
 * 不支持物理删除：移除角色/服装 = 保存时置为下架，玩家端立即隐藏。
 */
const props = defineProps<{
  modelValue: boolean;
  themeId: string;
  themeName: string;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
}>();

interface EditCostume {
  id?: string;
  name: string;
  imageUrl: string;
  rentable: boolean;
  sizes: string;
  priceDeltaYuan: number;
  status: 'ONLINE' | 'OFFLINE';
}

interface EditCharacter {
  id?: string;
  name: string;
  genderHint: 'MALE' | 'FEMALE' | 'ANY';
  archetype: string;
  summary: string;
  bio: string;
  difficulty: number;
  fitTagsText: string;
  isCrossGender: boolean;
  emotionalLine: 'NONE' | 'LIGHT' | 'HEAVY';
  intimacyLevel: number;
  portraitUrl: string;
  status: 'ONLINE' | 'OFFLINE';
  costumes: EditCostume[];
}

const loading = ref(false);
const saving = ref(false);
const characters = ref<EditCharacter[]>([]);
const costumeIncluded = ref(false);
const viewportWidth = ref(window.innerWidth);
const drawerSize = computed(() => (viewportWidth.value <= 640 ? '100%' : '820px'));

function blankCostume(): EditCostume {
  return {
    name: '',
    imageUrl: '',
    rentable: false,
    sizes: '',
    priceDeltaYuan: 0,
    status: 'ONLINE',
  };
}

function blankCharacter(): EditCharacter {
  return {
    name: '',
    genderHint: 'ANY',
    archetype: '',
    summary: '',
    bio: '',
    difficulty: 3,
    fitTagsText: '',
    isCrossGender: false,
    emotionalLine: 'NONE',
    intimacyLevel: 0,
    portraitUrl: '',
    status: 'ONLINE',
    costumes: [blankCostume()],
  };
}

async function load(): Promise<void> {
  if (!props.themeId) {
    return;
  }
  loading.value = true;
  try {
    const data = await shopsApi.themeCharacters(props.themeId);
    costumeIncluded.value = data.costumeIncluded;
    characters.value = data.characters.map((item) => ({
      id: item.id,
      name: item.name,
      genderHint: (item.genderHint as EditCharacter['genderHint']) ?? 'ANY',
      archetype: item.archetype ?? '',
      summary: item.summary ?? '',
      bio: item.bio ?? '',
      difficulty: Number(item.difficulty ?? 3),
      fitTagsText: (item.fitTags ?? []).join('、'),
      isCrossGender: Boolean(item.isCrossGender),
      emotionalLine: (item.emotionalLine as EditCharacter['emotionalLine']) ?? 'NONE',
      intimacyLevel: Number(item.intimacyLevel ?? 0),
      portraitUrl: item.portraitUrl ?? '',
      status: item.status ?? 'ONLINE',
      costumes: (item.costumes ?? []).map((costume) => ({
        id: costume.id,
        name: costume.name,
        imageUrl: costume.imageUrl ?? '',
        rentable: Boolean(costume.rentable),
        sizes: costume.sizes ?? '',
        priceDeltaYuan: Number(costume.priceDelta ?? 0) / 100,
        status: costume.status ?? 'ONLINE',
      })),
    }));
  } catch {
    ElMessage.error('角色与服装加载失败');
    emit('update:modelValue', false);
  } finally {
    loading.value = false;
  }
}

function addCharacter(): void {
  if (characters.value.length >= 20) {
    ElMessage.warning('单主题最多 20 个角色');
    return;
  }
  characters.value.push(blankCharacter());
}

async function removeCharacter(index: number): Promise<void> {
  const target = characters.value[index];
  if (!target) return;
  if (target.id) {
    try {
      await ElMessageBox.confirm(
        `移除「${target.name || '未命名角色'}」后保存，会将该角色置为下架（不物理删除），玩家端立即隐藏。`,
        '移除角色',
        { confirmButtonText: '移除并下架', cancelButtonText: '取消', type: 'warning' },
      );
    } catch {
      return;
    }
  }
  characters.value.splice(index, 1);
}

function moveCharacter(index: number, delta: number): void {
  const next = index + delta;
  if (next < 0 || next >= characters.value.length) return;
  const list = [...characters.value];
  [list[index], list[next]] = [list[next], list[index]];
  characters.value = list;
}

function addCostume(character: EditCharacter): void {
  if (character.costumes.length >= 8) {
    ElMessage.warning('单个角色最多 8 套服装');
    return;
  }
  character.costumes.push(blankCostume());
}

function removeCostume(character: EditCharacter, index: number): void {
  if (character.costumes.length <= 1) {
    ElMessage.warning('至少保留一套服装；不需要可保存为空列表');
    return;
  }
  character.costumes.splice(index, 1);
}

function moveCostume(character: EditCharacter, index: number, delta: number): void {
  const next = index + delta;
  if (next < 0 || next >= character.costumes.length) return;
  const list = [...character.costumes];
  [list[index], list[next]] = [list[next], list[index]];
  character.costumes = list;
}

function buildPayload(): CharacterInput[] {
  return characters.value.map((item) => ({
    id: item.id,
    name: item.name.trim(),
    genderHint: item.genderHint,
    archetype: item.archetype.trim(),
    summary: item.summary.trim(),
    bio: item.bio.trim(),
    difficulty: Number(item.difficulty),
    fitTags: item.fitTagsText
      .split(/[、,，|]/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 5),
    isCrossGender: item.isCrossGender,
    emotionalLine: item.emotionalLine,
    intimacyLevel: Number(item.intimacyLevel),
    portraitUrl: item.portraitUrl.trim() || null,
    status: item.status,
    costumes: item.costumes.map((costume) => ({
      id: costume.id,
      name: costume.name.trim(),
      imageUrl: costume.imageUrl.trim() || null,
      rentable: costume.rentable,
      sizes: costume.sizes.trim(),
      priceDelta: Math.round(Number(costume.priceDeltaYuan) * 100),
      status: costume.status,
    })),
  }));
}

async function save(): Promise<void> {
  for (const [index, item] of characters.value.entries()) {
    if (!item.name.trim()) {
      ElMessage.warning(`第 ${index + 1} 个角色还没有填角色名`);
      return;
    }
    for (const costume of item.costumes) {
      if (!costume.name.trim()) {
        ElMessage.warning(`「${item.name}」还有未命名服装`);
        return;
      }
    }
  }
  saving.value = true;
  try {
    const result = await shopsApi.saveThemeCharacters(props.themeId, buildPayload());
    costumeIncluded.value = result.costumeIncluded;
    ElMessage.success('角色与服装已保存，玩家端即时生效');
    emit('update:modelValue', false);
  } catch {
    // 服务端错误由 HTTP 拦截器统一提示
  } finally {
    saving.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      viewportWidth.value = window.innerWidth;
      void load();
    }
  },
);
</script>

<template>
  <el-drawer
    :model-value="modelValue"
    :size="drawerSize"
    :title="`角色与服装 · ${themeName}`"
    destroy-on-close
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <div v-loading="loading" class="character-wrap">
      <div class="hint-bar">
        玩家端展示角色姓名、定位、难度与服装；不采集人脸照片，试装仅做无脸模板合成。
        排序即玩家端横滑顺序，下架后立即隐藏。
      </div>
      <div v-if="!costumeIncluded" class="hint-bar hint-bar--muted">
        门店「基础换装含票价」当前关闭：玩家端不会写「含服装」，只展示服装清单与到店咨询。
        可在基础配置 → 规则中开启。
      </div>

      <div v-for="(character, characterIndex) in characters" :key="character.id ?? `new-${characterIndex}`" class="character-card">
        <div class="character-head">
          <div class="character-title">
            <span class="index sh-mono">{{ characterIndex + 1 }}</span>
            <span class="strong">{{ character.name || '未命名角色' }}</span>
            <el-tag v-if="character.id" size="small" :type="character.status === 'ONLINE' ? 'success' : 'info'">
              {{ character.status === 'ONLINE' ? '上架' : '下架' }}
            </el-tag>
            <el-tag v-if="character.costumes.length > 0" size="small" type="warning" effect="plain">
              可试装
            </el-tag>
          </div>
          <div class="character-actions">
            <el-switch
              v-model="character.status"
              size="small"
              active-value="ONLINE"
              inactive-value="OFFLINE"
              active-text="上架"
              inactive-text="下架"
              inline-prompt
            />
            <el-button link size="small" :disabled="characterIndex === 0" @click="moveCharacter(characterIndex, -1)">
              上移
            </el-button>
            <el-button
              link
              size="small"
              :disabled="characterIndex === characters.length - 1"
              @click="moveCharacter(characterIndex, 1)"
            >
              下移
            </el-button>
            <el-button link type="danger" size="small" @click="removeCharacter(characterIndex)">移除</el-button>
          </div>
        </div>

        <div class="form-grid">
          <el-form-item label="角色名" required>
            <el-input v-model="character.name" maxlength="20" placeholder="玩家看到的姓名" />
          </el-form-item>
          <el-form-item label="定位">
            <el-input v-model="character.archetype" maxlength="20" placeholder="如「港务稽查」" />
          </el-form-item>
          <el-form-item label="性别提示">
            <el-select v-model="character.genderHint">
              <el-option label="不限" value="ANY" />
              <el-option label="男性" value="MALE" />
              <el-option label="女性" value="FEMALE" />
            </el-select>
          </el-form-item>
          <el-form-item label="扮演难度（1-5）">
            <el-input-number v-model="character.difficulty" :min="1" :max="5" size="small" />
          </el-form-item>
          <el-form-item label="情感线">
            <el-select v-model="character.emotionalLine">
              <el-option label="无" value="NONE" />
              <el-option label="轻" value="LIGHT" />
              <el-option label="重" value="HEAVY" />
            </el-select>
          </el-form-item>
          <el-form-item label="互动强度（0-3）">
            <el-input-number v-model="character.intimacyLevel" :min="0" :max="3" size="small" />
          </el-form-item>
          <el-form-item label="允许反串">
            <el-switch v-model="character.isCrossGender" size="small" />
          </el-form-item>
          <el-form-item label="适配标签（顿号分隔）">
            <el-input v-model="character.fitTagsText" maxlength="60" placeholder="推理、机制、口才" />
          </el-form-item>
        </div>
        <el-form-item label="一句话介绍（≤40 字，不剧透）">
          <el-input v-model="character.summary" maxlength="40" show-word-limit />
        </el-form-item>
        <el-form-item label="角色介绍（≤300 字，只写身份/性格/关系）">
          <el-input v-model="character.bio" type="textarea" :rows="2" maxlength="300" show-word-limit />
        </el-form-item>
        <el-form-item label="定妆图 URL（门店实拍或授权素材）">
          <div class="media-field">
            <MediaThumb
              :src="character.portraitUrl"
              :name="character.name || '角色'"
              :width="44"
              :height="58"
            />
            <el-input
              v-model="character.portraitUrl"
              maxlength="500"
              placeholder="/api/media/sh-demo/characters/101.webp"
            />
          </div>
        </el-form-item>

        <div class="costume-head">
          <span class="small muted">服装（{{ character.costumes.length }} 套，可租/尺码/加价仅到店口径）</span>
          <el-button link type="primary" size="small" @click="addCostume(character)">新增服装</el-button>
        </div>
        <div v-for="(costume, costumeIndex) in character.costumes" :key="costume.id ?? `new-c-${costumeIndex}`" class="costume-row">
          <div class="costume-grid">
            <el-input v-model="costume.name" size="small" maxlength="30" placeholder="服装名" />
            <el-input v-model="costume.sizes" size="small" maxlength="30" placeholder="尺码 S/M/L" />
            <el-input-number v-model="costume.priceDeltaYuan" size="small" :min="0" :precision="2" :step="10" />
            <el-checkbox v-model="costume.rentable" size="small">可租</el-checkbox>
            <el-switch
              v-model="costume.status"
              size="small"
              active-value="ONLINE"
              inactive-value="OFFLINE"
              active-text="上架"
              inactive-text="下架"
              inline-prompt
            />
          </div>
          <div class="costume-sub">
            <MediaThumb
              :src="costume.imageUrl"
              :name="costume.name || '服装'"
              :width="32"
              :height="42"
            />
            <el-input
              v-model="costume.imageUrl"
              size="small"
              maxlength="500"
              placeholder="/api/media/sh-demo/costumes/201.webp"
            />
            <div class="costume-tools">
              <el-button link size="small" :disabled="costumeIndex === 0" @click="moveCostume(character, costumeIndex, -1)">
                上移
              </el-button>
              <el-button
                link
                size="small"
                :disabled="costumeIndex === character.costumes.length - 1"
                @click="moveCostume(character, costumeIndex, 1)"
              >
                下移
              </el-button>
              <el-button link type="danger" size="small" @click="removeCostume(character, costumeIndex)">删除</el-button>
            </div>
          </div>
        </div>
        <div v-if="!character.costumes.length" class="costume-empty">
          暂无服装：角色仍会展示，但不会出现「可试装」入口。
        </div>
      </div>

      <div v-if="!characters.length && !loading" class="empty-state">
        还没有角色。补 3 个以上角色后，玩家端会出现在「角色与服装」横滑里。
      </div>

      <el-button class="add-btn" plain size="small" @click="addCharacter">新增角色</el-button>
    </div>

    <template #footer>
      <div class="drawer-footer">
        <span class="small muted">保存为全量覆盖：移除的角色/服装会下架，不物理删除。</span>
        <div class="spacer" />
        <el-button size="small" @click="emit('update:modelValue', false)">取消</el-button>
        <el-button type="primary" size="small" :loading="saving" @click="save">保存角色与服装</el-button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.character-wrap {
  padding-right: 4px;
}

.hint-bar {
  margin-bottom: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--bg-2, rgba(255, 255, 255, 0.02));
  color: var(--faint);
  font-size: 11.5px;
  line-height: 1.6;
}

.hint-bar--muted {
  border-style: dashed;
}

.character-card {
  margin-bottom: 14px;
  padding: 12px;
  border: 1px solid var(--line-2);
  border-radius: 9px;
}

.character-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.character-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.character-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 1px solid var(--line-2);
  color: var(--faint);
  font-size: 10px;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 12px;
}

.media-field {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
}

.media-field .el-input {
  flex: 1;
}

.costume-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 4px 0 6px;
}

.costume-row {
  margin-bottom: 8px;
  padding: 8px;
  border: 1px dashed var(--line-2);
  border-radius: 7px;
}

.costume-grid {
  display: grid;
  grid-template-columns: 1.4fr 1fr 0.9fr auto auto;
  gap: 6px;
  align-items: center;
}

.costume-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.costume-sub .el-input {
  flex: 1;
}

.costume-tools {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.costume-empty {
  padding: 8px;
  color: var(--faint);
  font-size: 11px;
}

.empty-state {
  padding: 18px;
  border: 1px dashed var(--line-2);
  border-radius: 9px;
  color: var(--faint);
  font-size: 11.5px;
  text-align: center;
}

.add-btn {
  width: 100%;
  margin-bottom: 8px;
}

.drawer-footer {
  display: flex;
  align-items: center;
  gap: 8px;
}

.drawer-footer .spacer {
  flex: 1;
}

@media (max-width: 720px) {
  .form-grid,
  .costume-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .character-head {
    flex-direction: column;
    align-items: flex-start;
  }

  .drawer-footer > .small {
    display: none;
  }
}
</style>
