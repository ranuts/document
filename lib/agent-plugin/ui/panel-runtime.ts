import { localStorageSetItem } from 'ranuts/utils';
import { t } from '@ranuts/shared/i18n';
import { DEFAULT_CPU_MODEL_URL, LocalInferenceProvider } from '@ranuts/agent-core/llm/local';
import { WEBLLM_MODELS } from '@ranuts/agent-core/llm/webllm';
import type { LocalLLMProvider } from '@ranuts/agent-core/llm/types';
import { modelSourceIdentity, type ModelSelection } from '@ranuts/agent-core/llm/model-source';
import { rememberModelSource, rememberedModelSources } from '@ranuts/agent-core/llm/model-cache';
import { WllamaProvider } from '@ranuts/agent-core/llm/wllama';
import type { GenerationOptions } from '@ranuts/agent-core/llm/generation';
import { prepareAssistantOffline } from '../../assistant-offline';
import { AgentChatController, type ChatTurn } from './controller';
import { createDocumentControllerBindings } from './controller-bindings';
import type { EndpointConnection } from './endpoint-lifecycle';
import { extractModelName } from './panel-chrome';

type ValueElement = HTMLElement & { value: string };
type ControllerBaseOptions = NonNullable<Parameters<typeof createDocumentControllerBindings>[0]['base']>;

export interface PanelControllerState {
  controller: AgentChatController | null;
  controllerKind: string;
  webllmProvider: LocalLLMProvider | null;
  localProviderKey: string;
  localProviderModel: ModelSelection | undefined;
  loadingBackend: 'webllm' | 'wllama' | undefined;
}

export interface BuildPanelControllerDeps {
  state: PanelControllerState;
  localOnly: boolean;
  hasRuntimeCleanup: boolean;
  currentProvider: () => 'webllm' | 'wllama';
  getControllerGeneration: () => number;
  getConversationRevision: () => number;
  isModelLoading: () => boolean;
  proposalMode: boolean;
  useEndpointForChat: () => boolean;
  endpointConnection: EndpointConnection;
  controllerOptions: ControllerBaseOptions;
  historyStorage: ControllerBaseOptions['storage'];
  generationOptions: GenerationOptions;
  ggufUrl: ValueElement;
  ggufFiles: HTMLInputElement;
  ggufCpu: HTMLInputElement;
  note: HTMLElement;
  loadingStatus: HTMLElement;
  selectedLocalModel: () => string;
  localSource: () => Omit<ModelSelection, 'id'>;
  appendTurn: (turn: ChatTurn) => void;
  updateFileProgress: (loaded: number, total: number) => void;
  updateLoadProgress: (fraction?: number) => void;
  syncRuntimeStatus: () => void;
  syncSidebar: () => void;
}

/** Build or reuse the active AgentChatController for endpoint, wllama, or WebLLM backends. */
export function buildPanelController(deps: BuildPanelControllerDeps): AgentChatController | null {
  const {
    state,
    localOnly,
    hasRuntimeCleanup,
    currentProvider,
    getControllerGeneration,
    getConversationRevision,
    isModelLoading,
    proposalMode,
    useEndpointForChat,
    endpointConnection,
    controllerOptions,
    historyStorage,
    generationOptions,
    ggufUrl,
    ggufFiles,
    ggufCpu,
    note,
    loadingStatus,
    selectedLocalModel,
    localSource,
    appendTurn,
    updateFileProgress,
    updateLoadProgress,
    syncRuntimeStatus,
    syncSidebar,
  } = deps;

  if (hasRuntimeCleanup) return null;
  const id = currentProvider();
  const generation = getControllerGeneration();
  const conversation = getConversationRevision();
  const isCurrent = () => generation === getControllerGeneration() && conversation === getConversationRevision();
  const emit = (turn: ChatTurn): void => {
    if (isCurrent()) appendTurn(turn);
  };
  const options = createDocumentControllerBindings({
    base: { ...controllerOptions, storage: historyStorage },
    isCurrent,
    appendTurn,
  });

  if (
    !localOnly &&
    (!proposalMode || endpointConnection.current?.toolCallingMode === 'native') &&
    useEndpointForChat() &&
    endpointConnection.current
  ) {
    const kind = `endpoint:${endpointConnection.revision}`;
    if (!state.controller || state.controllerKind !== kind) {
      state.controller?.dispose();
      state.controller = new AgentChatController(endpointConnection.current, emit, { ...options, tools: {} });
      state.controllerKind = kind;
    }
    return state.controller;
  }

  if (id === 'wllama') {
    if (!state.controller || state.controllerKind !== 'wllama') {
      state.controller?.dispose();
      state.localProviderKey = 'wllama';
      state.webllmProvider ??= new WllamaProvider({
        prepareRuntimeAssets: prepareAssistantOffline,
        generation: generationOptions,
        modelUrl: ggufUrl.value.trim(),
        modelFiles: Array.from(ggufFiles.files ?? []),
        cpuOnly: ggufCpu.checked,
        onProgress: ({ loaded, total }) => {
          if (generation !== getControllerGeneration() || !isModelLoading()) return;
          note.textContent = `${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`;
          updateFileProgress(loaded, total);
        },
      });
      state.controller = new AgentChatController(state.webllmProvider, emit, options);
      state.controllerKind = 'wllama';
    }
    return state.controller;
  }

  if (id === 'webllm') {
    const model = { id: selectedLocalModel(), ...localSource() };
    const kind = `webllm:${modelSourceIdentity(model.id, model)}`;
    if (!state.controller || state.controllerKind !== kind) {
      // Local writing candidates use text generation; the app owns any future
      // preview/apply workflow instead of exposing native model tools.
      state.controller?.dispose();
      if (!state.webllmProvider || state.localProviderKey !== kind) {
        state.localProviderKey = kind;
        state.localProviderModel = model;
        state.webllmProvider = new LocalInferenceProvider({
          prepareRuntimeAssets: prepareAssistantOffline,
          generation: generationOptions,
          webllm: {
            model: model.id,
            modelUrl: model.modelUrl,
            modelLibUrl: model.modelLibUrl,
            chatOnly: true,
            onUnavailable: () => {
              if (generation !== getControllerGeneration() || isModelLoading()) return;
              syncRuntimeStatus();
              note.textContent = t('agentLoadModel');
              syncSidebar();
            },
            onProgress: (p) => {
              if (
                generation === getControllerGeneration() &&
                isModelLoading() &&
                currentProvider() === 'webllm' &&
                state.loadingBackend !== 'wllama'
              ) {
                note.textContent = p.text;
                updateLoadProgress(p.progress);
              }
            },
          },
          wllama: {
            modelUrl: ggufUrl.value.trim() || undefined,
            onProgress: ({ loaded, total }) => {
              if (generation === getControllerGeneration() && isModelLoading() && state.loadingBackend !== 'webllm') {
                note.textContent = `${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`;
                updateFileProgress(loaded, total);
              }
            },
          },
          onBackend: (backend) => {
            if (generation === getControllerGeneration() && isModelLoading()) {
              state.loadingBackend = backend;
              note.textContent = t('agentPreparing');
              loadingStatus.title =
                backend === 'wllama'
                  ? extractModelName(ggufUrl.value.trim() || DEFAULT_CPU_MODEL_URL)
                  : selectedLocalModel();
              updateLoadProgress();
            }
          },
        });
      }
      state.controller = new AgentChatController(state.webllmProvider, emit, options);
      state.controllerKind = kind;
    }
    return state.controller;
  }

  return null;
}

export interface LoadPanelModelDeps {
  canStart: () => boolean;
  getControllerGeneration: () => number;
  getRuntimeCleanup: () => Promise<void> | null;
  hasRuntimeCleanupFailed: () => boolean;
  getWebllmProvider: () => LocalLLMProvider | null;
  getLocalProviderModel: () => ModelSelection | undefined;
  currentProvider: () => 'webllm' | 'wllama';
  loadBtn: HTMLElement;
  ggufLoad: HTMLElement;
  loadStop: HTMLElement;
  ggufStop: HTMLElement;
  localModelId: ValueElement;
  modelSelect: { value: string };
  cacheList: HTMLDetailsElement;
  note: HTMLElement;
  setModelLoading: (loading: boolean) => void;
  setLoadingBackend: (backend: 'webllm' | 'wllama' | undefined) => void;
  clearLoadingFraction: () => void;
  incrementLoadAttempt: () => void;
  onConfigured: () => void;
  refreshSendAvailability: () => void;
  syncSidebar: () => void;
  syncRuntimeStatus: () => void;
  buildLocalController: () => void;
  refreshCache: () => Promise<void>;
  appendTurn: (turn: ChatTurn) => void;
}

/** Download and warm the selected local model (WebLLM or GGUF), with progress and error handling. */
export async function loadPanelModel(deps: LoadPanelModelDeps): Promise<void> {
  if (!deps.canStart()) return;
  const {
    getControllerGeneration,
    getRuntimeCleanup,
    hasRuntimeCleanupFailed,
    getWebllmProvider,
    getLocalProviderModel,
    currentProvider,
    loadBtn,
    ggufLoad,
    loadStop,
    ggufStop,
    localModelId,
    modelSelect,
    cacheList,
    note,
    setModelLoading,
    setLoadingBackend,
    clearLoadingFraction,
    incrementLoadAttempt,
    onConfigured,
    refreshSendAvailability,
    syncSidebar,
    syncRuntimeStatus,
    buildLocalController,
    refreshCache,
    appendTurn,
  } = deps;

  const actionFocused = document.activeElement === loadBtn || document.activeElement === ggufLoad;
  const generation = getControllerGeneration();
  let loading: LocalLLMProvider | null = null;
  setModelLoading(true);
  setLoadingBackend(currentProvider() === 'wllama' ? 'wllama' : undefined);
  refreshSendAvailability();
  syncSidebar();
  clearLoadingFraction();
  syncRuntimeStatus();
  note.textContent = t('agentPreparing');
  incrementLoadAttempt();
  loadBtn.setAttribute('disabled', '');
  ggufLoad.setAttribute('disabled', '');
  ggufStop.hidden = currentProvider() !== 'wllama';
  loadStop.hidden = currentProvider() !== 'webllm';
  if (actionFocused) (currentProvider() === 'wllama' ? ggufStop : loadStop).focus();
  try {
    const cleanup = getRuntimeCleanup();
    if (cleanup) await cleanup;
    if (generation !== getControllerGeneration()) return;
    buildLocalController();
    loading = getWebllmProvider();
    if (!loading) return;
    await loading.preload();
    if (loading === getWebllmProvider() && generation === getControllerGeneration()) {
      note.textContent = t('agentModelLoaded');
      onConfigured();
      if (currentProvider() === 'webllm' && !localModelId.value.trim())
        localStorageSetItem('agent-local-preset', modelSelect.value);
      const model = getLocalProviderModel();
      if (currentProvider() === 'webllm' && model) {
        const remembered = rememberedModelSources().find(
          (item) => modelSourceIdentity(item.id, item) === modelSourceIdentity(model.id, model),
        );
        rememberModelSource({
          ...model,
          label: remembered?.label ?? WEBLLM_MODELS.find((item) => item.id === model.id)?.label ?? model.id,
        });
      }
      syncSidebar();
      if (currentProvider() === 'webllm' || cacheList.open) void refreshCache();
    }
  } catch (error) {
    if (generation === getControllerGeneration() && loading === getWebllmProvider()) {
      const cleanupFailed = hasRuntimeCleanupFailed();
      const invalidSource = error instanceof Error && error.name === 'ModelSourceError';
      note.textContent = t(
        cleanupFailed ? 'agentModelCleanupFailed' : invalidSource ? 'agentModelSourceInvalid' : 'agentModelLoadFailed',
      );
      appendTurn({
        role: 'error',
        text: cleanupFailed
          ? t('agentModelCleanupFailed')
          : invalidSource
            ? t('agentModelSourceInvalid')
            : (typeof error === 'object' && error !== null && 'name' in error && error.name === 'QuotaExceededError') ||
                String(error).includes('QuotaExceededError')
              ? t('agentModelQuota')
              : t('agentModelLoadFailed'),
      });
    }
  } finally {
    if (generation === getControllerGeneration()) {
      setModelLoading(false);
      syncRuntimeStatus();
      ggufStop.hidden = true;
      loadStop.hidden = true;
    }
  }
}
