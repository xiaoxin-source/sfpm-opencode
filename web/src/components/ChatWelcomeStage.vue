<script setup lang="ts">
import SvgIcon from './SvgIcon.vue';

const emit = defineEmits<{
  (e: 'trigger-file-select', accept: string, autoPromptHint?: string): void;
  (e: 'attach-sample-excel'): void;
}>();
</script>

<template>
  <div class="welcome-stage">
    <h1 class="welcome-title">准备开始哪项需求交付？</h1>
    <p class="welcome-desc">
      上传 Excel 需求清单或 Word 模板，在同一会话内完成 COSMIC 度量、需求文档与架构图交付。
    </p>

    <div class="welcome-entry-grid">
      <button
        type="button"
        class="welcome-entry-card"
        @click="emit('trigger-file-select', '.xlsx,.xls')"
      >
        <div class="entry-icon-wrap">
          <SvgIcon name="table" :size="18" />
        </div>
        <div class="entry-title">COSMIC 功能点度量</div>
        <div class="entry-sub">上传需求 Excel，自动拆解功能过程与 CFP 点数</div>
      </button>

      <button
        type="button"
        class="welcome-entry-card"
        @click="
          emit(
            'trigger-file-select',
            '.xlsx,.xls,.docx',
            '我想生成软件需求规格说明书，请帮我检查已上传文件并推荐生成字段与配置',
          )
        "
      >
        <div class="entry-icon-wrap">
          <SvgIcon name="file-text" :size="18" />
        </div>
        <div class="entry-title">需求规格说明书</div>
        <div class="entry-sub">自定义 Word 模板保真套打，支持 Doc1 / Doc2</div>
      </button>

      <button
        type="button"
        class="welcome-entry-card"
        @click="
          emit(
            'trigger-file-select',
            '.xlsx,.xls',
            '我想基于上传的 Excel 生成系统功能架构图、用例图和时序图，请帮我确认生成配置',
          )
        "
      >
        <div class="entry-icon-wrap">
          <SvgIcon name="network" :size="18" />
        </div>
        <div class="entry-title">架构图与 UML 制图</div>
        <div class="entry-sub">批量生成架构图、用例图与标准 UML 2.5 时序图</div>
      </button>
    </div>

    <button type="button" class="welcome-sample-link" @click="emit('attach-sample-excel')">
      <SvgIcon name="sparkle" :size="14" />
      <span>载入标准 14 列示例 Excel 体验全链路</span>
    </button>
  </div>
</template>
