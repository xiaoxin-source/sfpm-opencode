import { computed, onMounted, onUnmounted, ref, type Ref } from 'vue';
import {
  studioApi,
  type ConversationDetail,
  type DiagramArtifactEntry,
  type GeneratedArtifact,
  type WorkspaceAssetsSummary,
} from '../api';
import type {
  PreviewDocData,
  PreviewExcelData,
  WorkspacePaneTab,
} from '../components/WorkspaceSplitPane.vue';
import { toast } from './useToast';

const RIGHT_PANE_WIDTH_KEY = 'sfpm_right_pane_width';

function loadSavedRightPaneWidth(): number {
  try {
    const n = Number(window.localStorage.getItem(RIGHT_PANE_WIDTH_KEY));
    if (Number.isFinite(n) && n >= 380 && n <= 1200) return n;
  } catch {
    // Ignore storage error
  }
  return 560;
}

export function useWorkspacePane(options: {
  currentConv: Ref<ConversationDetail | null>;
  ensureConversation: () => Promise<string>;
}) {
  const { currentConv, ensureConversation } = options;

  const rightPaneOpen = ref(false);
  const rightPaneTab = ref<WorkspacePaneTab>('assets');
  const rightPaneMaximized = ref(false);
  const rightPaneWidth = ref<number>(
    typeof window !== 'undefined' ? loadSavedRightPaneWidth() : 560,
  );
  const isResizingRightPane = ref(false);

  const workspaceAssets = ref<WorkspaceAssetsSummary | null>(null);
  const assetsLoading = ref(false);
  const activePreviewArtifact = ref<GeneratedArtifact | null>(null);
  const previewLoading = ref(false);
  const previewExcelData = ref<PreviewExcelData | null>(null);
  const previewDocData = ref<PreviewDocData | null>(null);
  const activeDiagram = ref<DiagramArtifactEntry | null>(null);
  const loadedFullDiagrams = ref<DiagramArtifactEntry[]>([]);

  const allSessionDiagrams = computed<DiagramArtifactEntry[]>(() => {
    const byId = new Map<string, DiagramArtifactEntry>();
    const arts = currentConv.value?.artifacts || [];
    for (const art of arts) {
      if (art.artifactType === 'diagram-bundle' && art.diagramStats?.items?.length) {
        for (const item of art.diagramStats.items) {
          byId.set(item.diagramId, item);
        }
      }
    }
    for (const item of loadedFullDiagrams.value) {
      byId.set(item.diagramId, item);
    }
    if (activeDiagram.value && !byId.has(activeDiagram.value.diagramId)) {
      byId.set(activeDiagram.value.diagramId, activeDiagram.value);
    }
    const order: Record<string, number> = { ARCHITECTURE: 0, USE_CASE: 1, SEQUENCE: 2 };
    return Array.from(byId.values()).sort((a, b) => {
      const ka = order[a.kind] ?? 9;
      const kb = order[b.kind] ?? 9;
      if (ka !== kb) return ka - kb;
      return a.diagramId.localeCompare(b.diagramId, 'zh-CN', { numeric: true });
    });
  });

  function resetRightPaneConversationData() {
    activePreviewArtifact.value = null;
    previewExcelData.value = null;
    previewDocData.value = null;
    activeDiagram.value = null;
    loadedFullDiagrams.value = [];
    workspaceAssets.value = null;
  }

  function closeRightPane() {
    rightPaneOpen.value = false;
    rightPaneMaximized.value = false;
  }

  async function refreshWorkspaceAssets() {
    const convId = currentConv.value?.id;
    if (!convId) return;
    assetsLoading.value = true;
    try {
      const res = await studioApi.getWorkspaceAssets(convId);
      if (currentConv.value?.id === convId) {
        workspaceAssets.value = res.assets;
      }
    } catch {
      // Non-fatal
    } finally {
      assetsLoading.value = false;
    }
  }

  async function openArtifactPreview(artifact: GeneratedArtifact) {
    if (!currentConv.value) return;
    activePreviewArtifact.value = artifact;
    rightPaneOpen.value = true;
    rightPaneTab.value = 'preview';
    previewLoading.value = true;
    previewExcelData.value = null;
    previewDocData.value = null;
    void refreshWorkspaceAssets();
    try {
      const res = await studioApi.previewArtifact(currentConv.value.id, artifact.id, 200);
      if (res.docPreview) {
        previewDocData.value = {
          artifact: res.artifact,
          ...res.docPreview,
        };
      } else if (res.preview) {
        previewExcelData.value = {
          artifact: res.artifact,
          ...res.preview,
        };
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      previewLoading.value = false;
    }
  }

  function openDiagramInPane(diag: DiagramArtifactEntry) {
    activeDiagram.value = diag;
    rightPaneOpen.value = true;
    rightPaneTab.value = 'diagram';
    void refreshWorkspaceAssets();
  }

  async function openDiagramByIdInPane(diagramId: string) {
    const existing = allSessionDiagrams.value.find((d) => d.diagramId === diagramId);
    if (existing) {
      openDiagramInPane(existing);
      return;
    }
    const latestBundle = [...(currentConv.value?.artifacts || [])]
      .reverse()
      .find((a) => a.artifactType === 'diagram-bundle');
    if (latestBundle && currentConv.value) {
      try {
        const res = await studioApi.previewArtifact(currentConv.value.id, latestBundle.id);
        if (res.diagramPreview?.items?.length) {
          loadedFullDiagrams.value = res.diagramPreview.items;
          const matched = res.diagramPreview.items.find((d) => d.diagramId === diagramId);
          if (matched) {
            openDiagramInPane(matched);
            return;
          }
        }
      } catch (err) {
        toast.error(`加载图表详情失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async function syncRightPaneForCurrentConversation() {
    await refreshWorkspaceAssets();
    const arts = currentConv.value?.artifacts || [];
    if (rightPaneTab.value === 'preview') {
      const latestDocOrExcel = [...arts]
        .reverse()
        .find(
          (a) =>
            !a.artifactType ||
            a.artifactType === 'cosmic-excel' ||
            a.artifactType === 'requirement-docx',
        );
      if (latestDocOrExcel) {
        await openArtifactPreview(latestDocOrExcel);
      }
    } else if (rightPaneTab.value === 'diagram') {
      if (allSessionDiagrams.value.length > 0) {
        activeDiagram.value = allSessionDiagrams.value[0];
      }
    }
  }

  async function handleLiveArtifactArrived(artifact: GeneratedArtifact) {
    void refreshWorkspaceAssets();
    if (
      (!artifact.artifactType ||
        artifact.artifactType === 'cosmic-excel' ||
        artifact.artifactType === 'requirement-docx') &&
      rightPaneTab.value === 'preview'
    ) {
      await openArtifactPreview(artifact);
    } else if (artifact.artifactType === 'diagram-bundle' && artifact.diagramStats?.items?.length) {
      if (rightPaneTab.value === 'diagram') {
        const prevId = activeDiagram.value?.diagramId;
        const updatedMatch = prevId
          ? artifact.diagramStats.items.find((d) => d.diagramId === prevId)
          : null;
        activeDiagram.value = updatedMatch || artifact.diagramStats.items[0];
      }
    }
  }

  async function openAssetsDrawer() {
    await ensureConversation();
    rightPaneOpen.value = true;
    rightPaneTab.value = 'assets';
    await refreshWorkspaceAssets();
  }

  async function toggleWorkspacePane() {
    if (rightPaneOpen.value) {
      closeRightPane();
      return;
    }
    await openAssetsDrawer();
  }

  async function handleRightPaneTabChange(tab: WorkspacePaneTab) {
    rightPaneTab.value = tab;
    if (tab === 'assets') {
      await refreshWorkspaceAssets();
    } else if (tab === 'preview' && !previewExcelData.value && !previewDocData.value) {
      const latestDocOrExcel = [...(currentConv.value?.artifacts || [])]
        .reverse()
        .find(
          (a) =>
            !a.artifactType ||
            a.artifactType === 'cosmic-excel' ||
            a.artifactType === 'requirement-docx',
        );
      if (latestDocOrExcel) {
        await openArtifactPreview(latestDocOrExcel);
      }
    } else if (tab === 'diagram' && !activeDiagram.value) {
      if (allSessionDiagrams.value.length > 0) {
        activeDiagram.value = allSessionDiagrams.value[0];
      }
    }
  }

  function startResizeRightPane(ev: MouseEvent) {
    ev.preventDefault();
    if (rightPaneMaximized.value) return;
    isResizingRightPane.value = true;
    const startX = ev.clientX;
    const startWidth = rightPaneWidth.value;

    const onMouseMove = (moveEv: MouseEvent) => {
      const delta = startX - moveEv.clientX;
      const maxW = Math.max(460, Math.floor(window.innerWidth * 0.72));
      const nextW = Math.min(maxW, Math.max(380, startWidth + delta));
      rightPaneWidth.value = nextW;
    };

    const onMouseUp = () => {
      isResizingRightPane.value = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      try {
        window.localStorage.setItem(RIGHT_PANE_WIDTH_KEY, String(rightPaneWidth.value));
      } catch {
        // Ignore storage error
      }
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  function handleEscapeMaximize(ev: KeyboardEvent) {
    if (ev.key === 'Escape' && rightPaneMaximized.value) {
      rightPaneMaximized.value = false;
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', handleEscapeMaximize);
  });

  onUnmounted(() => {
    window.removeEventListener('keydown', handleEscapeMaximize);
  });

  return {
    rightPaneOpen,
    rightPaneTab,
    rightPaneMaximized,
    rightPaneWidth,
    isResizingRightPane,
    workspaceAssets,
    assetsLoading,
    activePreviewArtifact,
    previewLoading,
    previewExcelData,
    previewDocData,
    activeDiagram,
    allSessionDiagrams,
    resetRightPaneConversationData,
    closeRightPane,
    refreshWorkspaceAssets,
    openArtifactPreview,
    openDiagramInPane,
    openDiagramByIdInPane,
    syncRightPaneForCurrentConversation,
    handleLiveArtifactArrived,
    openAssetsDrawer,
    toggleWorkspacePane,
    handleRightPaneTabChange,
    startResizeRightPane,
  };
}
