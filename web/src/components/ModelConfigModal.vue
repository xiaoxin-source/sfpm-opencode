<script setup lang="ts">
import { ref, watch } from 'vue';
import { studioApi, type ModelProfileDto } from '../api';
import { toast } from '../composables/useToast';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  visible: boolean;
  models: ModelProfileDto[];
  selectedModelId: string;
  opencodeServeUrl: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved', modelId: string): void;
  (e: 'deleted'): void;
}>();

const opencodeUrlInput = ref(props.opencodeServeUrl || 'http://127.0.0.1:4096');
const editingModel = ref<{
  id?: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  isDefault: boolean;
}>({
  name: '',
  baseUrl: '',
  apiKey: '',
  modelId: '',
  isDefault: true,
});
const modelTestStatus = ref('');
const modelTesting = ref(false);

function loadProfileIntoForm(profile?: ModelProfileDto) {
  modelTestStatus.value = '';
  const target =
    profile ||
    props.models.find((m) => m.id === props.selectedModelId) ||
    props.models[0];
  if (target) {
    editingModel.value = {
      id: target.id,
      name: target.name,
      baseUrl: target.baseUrl,
      apiKey: target.apiKey,
      modelId: target.modelId,
      isDefault: Boolean(target.isDefault),
    };
  } else {
    resetNewModelForm();
  }
}

function resetNewModelForm() {
  modelTestStatus.value = '';
  editingModel.value = {
    id: undefined,
    name: '',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    modelId: 'deepseek-chat',
    isDefault: props.models.length === 0,
  };
}

watch(
  () => props.visible,
  (vis) => {
    if (vis) {
      opencodeUrlInput.value = props.opencodeServeUrl || 'http://127.0.0.1:4096';
      loadProfileIntoForm();
    }
  },
);

watch(
  () => props.opencodeServeUrl,
  (url) => {
    if (url) opencodeUrlInput.value = url;
  },
);

async function handleSaveModel() {
  try {
    const res = await studioApi.saveModel(editingModel.value);
    await studioApi.updateSettings(opencodeUrlInput.value);
    editingModel.value.id = res.model.id;
    modelTestStatus.value = '模型配置已保存';
    emit('saved', res.model.id);
  } catch (err) {
    modelTestStatus.value = `保存失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

async function handleDeleteModel(id: string) {
  try {
    await studioApi.deleteModel(id);
    emit('deleted');
    resetNewModelForm();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  }
}

async function handleTestModel() {
  modelTesting.value = true;
  modelTestStatus.value = '正在测试模型连通性...';
  try {
    const res = await studioApi.testModel({
      id: editingModel.value.id,
      baseUrl: editingModel.value.baseUrl,
      apiKey: editingModel.value.apiKey,
      modelId: editingModel.value.modelId,
    });
    if (res.ok) {
      if (res.supportsTools) {
        modelTestStatus.value = `连通正常 (${res.latencyMs} ms) · 已验证支持 Function Calling 工具调用`;
      } else {
        modelTestStatus.value = `基础对话连通 (${res.latencyMs} ms)，但工具调用检测异常：${res.toolsWarning || '可能不支持 Function Calling'}`;
      }
    } else {
      modelTestStatus.value = `连通失败 (${res.latencyMs} ms): ${res.error}`;
    }
  } catch (err) {
    modelTestStatus.value = `请求异常: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    modelTesting.value = false;
  }
}
</script>

<template>
  <div v-if="visible" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card">
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon name="settings" :size="16" />
          <span>模型配置与管理（OpenAI 兼容接口）</span>
        </span>
        <button class="icon-btn" title="关闭" @click="emit('close')">
          <SvgIcon name="x" :size="16" />
        </button>
      </div>
      <div class="modal-body">
        <div style="margin-bottom: 16px">
          <div
            style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px"
          >
            <strong style="font-size: 13px">已配置的模型列表</strong>
            <button class="btn btn-sm" @click="resetNewModelForm">
              <SvgIcon name="plus" :size="13" />
              <span>新增模型</span>
            </button>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px">
            <button
              v-for="m in models"
              :key="m.id"
              type="button"
              class="reqform-chip"
              :class="{ active: editingModel.id === m.id }"
              @click="loadProfileIntoForm(m)"
            >
              <span>{{ m.name }} ({{ m.modelId }})</span>
              <span v-if="m.isDefault" style="opacity: 0.8">[默认]</span>
            </button>
          </div>
        </div>

        <div class="form-grid">
          <div class="form-field">
            <label>显示名称</label>
            <input v-model="editingModel.name" placeholder="如 DeepSeek V3 / Qwen-Plus" />
          </div>
          <div class="form-field">
            <label>上游模型标识 (Model ID)</label>
            <input v-model="editingModel.modelId" placeholder="如 deepseek-chat / qwen-plus / gpt-4o" />
          </div>
          <div class="form-field full">
            <label>API Base URL (OpenAI 兼容地址)</label>
            <input v-model="editingModel.baseUrl" placeholder="如 https://api.deepseek.com/v1" />
          </div>
          <div class="form-field full">
            <label>API Key</label>
            <input
              v-model="editingModel.apiKey"
              type="password"
              placeholder="输入 API Key（已保存时显示 ********）"
            />
          </div>
          <div class="form-field full">
            <label style="display: inline-flex; align-items: center; gap: 6px; cursor: pointer">
              <input v-model="editingModel.isDefault" type="checkbox" style="height: auto" />
              设为新建对话的默认模型
            </label>
          </div>
          <div class="form-field full" style="border-top: 1px solid var(--border); padding-top: 12px">
            <label>本地 OpenCode Serve 地址</label>
            <input v-model="opencodeUrlInput" placeholder="http://127.0.0.1:4096" />
          </div>
        </div>

        <div v-if="modelTestStatus" class="model-test-status">
          {{ modelTestStatus }}
        </div>

        <div style="margin-top: 16px; display: flex; justify-content: space-between; gap: 10px">
          <div>
            <button
              v-if="editingModel.id && models.length > 1"
              class="btn btn-danger"
              @click="handleDeleteModel(editingModel.id)"
            >
              删除此模型
            </button>
          </div>
          <div style="display: flex; gap: 8px">
            <button class="btn" :disabled="modelTesting" @click="handleTestModel">
              <SvgIcon name="plug" :size="14" />
              <span>{{ modelTesting ? '测试中...' : '测试连通性' }}</span>
            </button>
            <button class="btn btn-primary" @click="handleSaveModel">保存配置</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
