import 'fake-indexeddb/auto';
import { afterEach, expect, vi, type Mock } from 'vitest';
import { createAgentPanel, setAgentPanelOpen } from '../../../lib/agent-plugin/ui/panel';
import { t } from '@ranuts/shared/i18n';
import { getEndpointKey } from '@ranuts/agent-core/llm/keys';
import { WllamaProvider } from '@ranuts/agent-core/llm/wllama';
import { AgentChatController } from '../../../lib/agent-plugin/ui/controller';
import { createHistoryStorage } from '../../../lib/agent-plugin/ui/storage';
import { ChatView } from '@ranuts/chat-ui';
import { RequestQueue } from '../../../lib/agent-plugin/ui/request-queue';
import { rememberModelSource } from '@ranuts/agent-core/llm/model-cache';
HTMLElement.prototype.scrollTo = vi.fn();
// Runtime tests explicitly prepare, as a user must now do from settings.
export function createPreparedPanel() {
  const panel = createAgentPanel();
  panel.querySelector<HTMLElement>('.agent-panel-load')!.click();
  return panel;
}

const state = vi.hoisted(() => ({
  queueStream: undefined as
    undefined | ((text: string, delta: (text: string) => void, signal?: AbortSignal) => Promise<void>),
  conversations: undefined as
    undefined | ReturnType<typeof import('../../../lib/agent-plugin/ui/sessions').createConversationStore>,
  conversationRepository: undefined as
    undefined | import('../../../lib/agent-plugin/ui/conversation-db').ConversationRepository,
  preload: vi.fn() as Mock,
  dispose: vi.fn().mockResolvedValue(undefined) as Mock,
  actionDispose: vi.fn() as Mock,
  progress: [] as Array<(value: { text: string; progress?: number }) => void>,
  unavailable: undefined as undefined | (() => void),
  ready: false,
  loadedSources: [] as Array<{ model?: string; modelUrl?: string; modelLibUrl?: string }>,
  nativeEndpoint: false,
  cached: false,
  cacheChecks: vi.fn() as Mock,
  cachedModel: 'Qwen3-4B-q4f16_1-MLC',
  cpuCached: false,
  deleteCache: vi.fn().mockResolvedValue(undefined) as Mock,
  editorKind: 'word' as 'word' | 'cell' | 'slide',
  readonly: false,
  activeBackend: undefined as 'webllm' | 'wllama' | undefined,
  stalled: false,
  generate: vi.fn() as Mock,
  toolPlan: vi.fn() as Mock,
  routing: vi.fn() as Mock,
  semanticResponse: undefined as string | undefined,
  pdfEffect: undefined as string | undefined,
  semanticGate: undefined as Promise<void> | undefined,
  structuredStream: undefined as import('@ranuts/agent-core/llm/types').LLMProvider['generateJSONStream'],
  targetCurrent: true,
  toolContext: 'slide' as 'slide' | 'cell' | 'word' | 'pdf',
  apply: vi.fn().mockResolvedValue('verified') as Mock,
  writing: vi.fn() as Mock,
  source: '',
  readText: undefined as string | undefined,
  readAnswer: vi.fn().mockResolvedValue('120') as Mock,
  actualDocumentTask: false,
  directTaskAnswer: undefined as undefined | ((delta?: (text: string) => void) => Promise<string>),
  editorReady: false,
  backend: undefined as undefined | ((backend: 'webllm' | 'wllama') => void),
  cpuProgress: undefined as undefined | ((value: { loaded: number; total: number }) => void),
  usage: undefined as import('@ranuts/agent-core/llm/types').LLMResponse['usage'],
}));
// Capture the actual owner so blank drafts need no test-only history row.
vi.mock('../../../lib/agent-plugin/ui/sessions', async (original) => {
  const actual = await original<typeof import('../../../lib/agent-plugin/ui/sessions')>();
  return {
    ...actual,
    createConversationStore: (...args: Parameters<typeof actual.createConversationStore>) => {
      const store = actual.createConversationStore(args[0], {
        ...args[1],
        ...(state.conversationRepository ? { repository: state.conversationRepository } : {}),
      });
      state.conversations = store;
      return store;
    },
  };
});
export function activeSession(): string {
  return state.conversations!.activeId;
}
export function openSession(panel: HTMLElement, id: string): void {
  if (panel.dataset.view !== 'history') panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
  const row = panel.querySelector<HTMLButtonElement>(`.agent-conversation-open[data-id="${id}"]`);
  expect(row, 'A nonempty conversation is available after opening History').not.toBeNull();
  row!.click();
}

// Existing routing fixtures exercise the bounded workflow for endpoints without
// native tool support. Native transport is covered separately below.
vi.mock('@ranuts/agent-core/llm/openai', async (original) => {
  const actual = await original<typeof import('@ranuts/agent-core/llm/openai')>();
  return {
    ...actual,
    OpenAIProvider: class extends actual.OpenAIProvider {
      constructor(...args: ConstructorParameters<typeof actual.OpenAIProvider>) {
        super(...args);
        if (!state.nativeEndpoint) Object.defineProperty(this, 'toolCallingMode', { value: 'schema' });
      }
    },
  };
});
vi.mock('@ranuts/agent-core/llm/webllm', async (original) => ({
  ...(await original<typeof import('@ranuts/agent-core/llm/webllm')>()),
  isWebGPUAvailable: () => true,
  isModelCached: async (id: string) => {
    state.cacheChecks(id);
    return state.cached && id === state.cachedModel;
  },
  WebLLMProvider: class {
    constructor(options: { onProgress: (value: { text: string }) => void }) {
      state.progress.push(options.onProgress);
    }
    preload = state.preload;
    dispose = state.dispose;
    isReady() {
      return state.ready;
    }
  },
}));
vi.mock('../../../lib/onlyoffice/readonly', () => ({ getReadonlyMode: () => state.readonly }));
vi.mock('@ranuts/agent-core/llm/model-cache', async (original) => ({
  ...(await original<typeof import('@ranuts/agent-core/llm/model-cache')>()),
  deleteCachedModel: state.deleteCache,
  listCachedGGUF: async () =>
    state.cpuCached
      ? [{ name: 'cpu-model.gguf', url: 'https://models.example/cpu-model.gguf', size: 100, complete: true }]
      : [],
  deleteCachedGGUF: state.deleteCache,
}));
vi.mock('../../../lib/agent-plugin/editor-bridge', () => ({
  getEditorApi: () =>
    state.editorReady
      ? {
          isDocumentLoadComplete: true,
          isLoadFullApi: true,
          pluginMethod_GetSelectedText: () => state.source,
          ...(state.editorKind === 'cell'
            ? {
                asc_getActiveRangeStr: () => 'B2',
                asc_getActiveWorksheetName: () => 'Sheet 1',
                wb: { getWorksheet: () => ({ model: { getRange3: () => ({ getValue: () => state.source }) } }) },
              }
            : state.editorKind === 'slide'
              ? {
                  getCurrentPage: () => 0,
                  WordControl: {
                    m_oLogicDocument: {
                      Slides: [],
                      GetCurrentController: () => ({
                        getTargetDocContent: () => ({
                          Content: [
                            {
                              Content: [
                                {
                                  Type: 39,
                                  Selection: { Use: true, StartPos: 0, EndPos: state.source.length },
                                  Content: [...state.source].map((character) => ({
                                    Type: 1,
                                    GetCodePoint: () => character.codePointAt(0),
                                  })),
                                },
                              ],
                            },
                          ],
                          GetSelectedText: () => state.source,
                        }),
                      }),
                    },
                  },
                }
              : {}),
        }
      : null,
}));
vi.mock('@ranuts/agent-core/llm/writing-task', async (original) => ({
  ...(await original<typeof import('@ranuts/agent-core/llm/writing-task')>()),
  generateWriting: state.writing,
}));
vi.mock('@ranuts/agent-core/llm/action-plan', () => ({ generateActionPlan: state.generate }));
vi.mock('@ranuts/agent-core/llm/local', async (original) => ({
  ...(await original<typeof import('@ranuts/agent-core/llm/local')>()),
  LocalInferenceProvider: class {
    get backend() {
      return state.activeBackend;
    }
    constructor(options: {
      webllm: {
        model?: string;
        modelUrl?: string;
        modelLibUrl?: string;
        onProgress: (value: { text: string }) => void;
        onUnavailable?: () => void;
      };
      onBackend?: (backend: 'webllm' | 'wllama') => void;
      wllama?: { onProgress: (value: { loaded: number; total: number }) => void };
    }) {
      state.loadedSources.push(options.webllm);
      state.progress.push(options.webllm.onProgress);
      state.unavailable = options.webllm.onUnavailable;
      state.backend = options.onBackend;
      state.cpuProgress = options.wllama?.onProgress;
    }
    preload = state.preload;
    dispose = state.dispose;
    isReady() {
      return state.ready;
    }
    get generateJSON() {
      return state.semanticResponse === undefined && state.pdfEffect === undefined
        ? undefined
        : async () => {
            await state.semanticGate;
            return {
              text: state.pdfEffect ? JSON.stringify({ effect: state.pdfEffect }) : state.semanticResponse!,
              toolCalls: [],
              stopReason: 'stop',
            };
          };
    }
    get generateJSONStream() {
      return state.structuredStream;
    }
    async chatStream(
      _messages: import('@ranuts/agent-core/llm/types').LLMMessage[],
      _tools: unknown,
      delta: (text: string) => void,
      signal?: AbortSignal,
    ) {
      if (state.queueStream)
        await state.queueStream(String(_messages.at(-1)?.content).split('User request:\n').at(-1)!, delta, signal);
      if (state.stalled)
        await new Promise((_resolve, reject) =>
          signal?.addEventListener(
            'abort',
            () => {
              state.ready = false;
              state.cached = false;
              state.cacheChecks.mockClear();
              state.editorKind = 'word';
              state.deleteCache.mockReset().mockResolvedValue(undefined);
              reject(signal.reason);
            },
            { once: true },
          ),
        );
      delta('answer');
      return {
        text: 'answer',
        toolCalls: [],
        stopReason: 'stop',
        assistant: { role: 'assistant', content: 'answer' },
        usage: state.usage,
      };
    }
  },
}));
vi.mock('../../../lib/agent-plugin/reviewed-action', () => ({
  captureActionTarget: () => ({ editor: 'word', label: 'DOCX', selectedText: state.source, isCurrent: () => true }),
  ReviewedAction: class {
    constructor(
      readonly target: unknown,
      readonly plan: unknown,
    ) {}
    isCurrent() {
      return true;
    }
    cancel() {}
    apply = state.apply;
  },
}));
vi.mock('../../../lib/agent-plugin/ui/request-intent', async (original) => {
  const actual = await original<typeof import('../../../lib/agent-plugin/ui/request-intent')>();
  return {
    ...actual,
    resolveRequestIntent: async (...args: unknown[]) =>
      state.semanticResponse !== undefined
        ? actual.resolveRequestIntent(...(args as Parameters<typeof actual.resolveRequestIntent>))
        : state.routing.getMockImplementation()
          ? state.routing(...args)
          : actual.classifyRequest(args[1] as string),
  };
});
vi.mock('../../../lib/agent-plugin/document-tool-plan', async (original) => ({
  ...(await original<typeof import('../../../lib/agent-plugin/document-tool-plan')>()),
  generateDocumentToolPlan: state.toolPlan,
}));
// Panel lifecycle fixtures supply a deterministic provider boundary; schema parsing
// and matched result continuation are tested against the real adapter separately.
vi.mock('../../../lib/agent-plugin/document-task', async (original) => {
  const actual = await original<typeof import('../../../lib/agent-plugin/document-task')>();
  const { runAgent } = await import('@ranuts/agent-core/runtime');
  const { createDocumentAgentTools } = await import('../../../lib/agent-plugin/document-agent-tools');
  const createSchemaTaskProvider = (
    provider: import('@ranuts/agent-core/llm/types').LLMProvider & { backend?: string },
    context: () => import('../../../lib/agent-plugin/document-context').DocumentContext,
  ): import('@ranuts/agent-core/llm/types').LLMProvider => {
    const chat = async (
      messages: import('@ranuts/agent-core/llm/types').LLMMessage[],
      _tools: unknown,
      signal?: AbortSignal,
      delta?: (text: string) => void,
    ): Promise<import('@ranuts/agent-core/llm/types').LLMResponse> => {
      if (state.directTaskAnswer) {
        const text = await state.directTaskAnswer(delta);
        return { text, toolCalls: [], stopReason: 'end_turn', assistant: { role: 'assistant', content: text } };
      }
      const results = messages.flatMap((m) =>
        typeof m.content === 'string' ? [] : m.content.filter((b) => b.type === 'tool_result'),
      );
      if (results.length) {
        const name = messages.flatMap((m) =>
          typeof m.content === 'string' ? [] : m.content.filter((b) => b.type === 'tool_use'),
        )[0]?.name;
        const text =
          name && ['get_presentation_text', 'get_cell', 'get_range', 'get_document_text'].includes(name)
            ? state.readText === ''
              ? t('agentNoReadableText')
              : await state.readAnswer(provider, messages[0].content, context(), messages.slice(1), signal, delta)
            : 'Reviewed operation finished.';
        return { text, toolCalls: [], stopReason: 'end_turn', assistant: { role: 'assistant', content: text } };
      }
      const plan = await state.toolPlan(provider, messages[0].content, context(), signal, {
        stableCapabilityPrefix: provider.backend === 'wllama',
      });
      const call = { id: 'fixture-call', name: plan.tool, input: plan.input };
      return {
        text: '',
        toolCalls: [call],
        stopReason: 'tool_use',
        assistant: { role: 'assistant', content: [{ type: 'tool_use', ...call }] },
      };
    };
    return {
      name: 'panel-fixture',
      isReady: () => true,
      streamingTextMode: 'answer-only',
      chat,
      chatStream: (messages, tools, delta, signal) => chat(messages, tools, signal, delta),
    };
  };
  return {
    ...actual,
    createSchemaTaskProvider,
    runDocumentTask: async (
      provider: import('@ranuts/agent-core/llm/types').LLMProvider,
      request: string,
      options: Parameters<typeof import('../../../lib/agent-plugin/document-task').runDocumentTask>[2],
    ) => {
      if (options.target.context.kind === 'pdf' || state.actualDocumentTask)
        return actual.runDocumentTask(provider, request, options);
      options.beforeRun?.();
      return runAgent(
        createSchemaTaskProvider(provider, () => options.target.context),
        request,
        { ...options, tools: createDocumentAgentTools(options) },
      );
    },
  };
});
vi.mock('../../../lib/agent-plugin/document-read-answer', () => ({ generateReadAnswer: state.readAnswer }));
vi.mock('../../../lib/agent-plugin/document-tool-action', () => {
  const capture = () => ({
    context:
      state.toolContext === 'pdf'
        ? { kind: 'pdf', page: 1 }
        : state.toolContext === 'cell'
          ? { kind: 'cell' }
          : state.toolContext === 'word'
            ? { kind: 'word' }
            : { kind: 'slide', page: 1 },
    label: 'PPT · 1',
    selectedText: '',
    isCurrent: () => state.targetCurrent,
  });
  return {
    captureDocumentToolTarget: capture,
    captureDocumentToolScope: capture,
    DocumentToolAction: class {
      dispose = state.actionDispose;
      cancel() {}
      isCurrent() {
        return state.targetCurrent;
      }
      apply = state.apply;
      get result() {
        return state.readText === undefined ? { verified: true, page: 2, count: 2 } : { text: state.readText };
      }
      constructor(
        readonly target: unknown,
        readonly plan: unknown,
      ) {}
    },
  };
});
afterEach(() => {
  localStorage.removeItem('agent-panel-provider');
  localStorage.removeItem('agent-local-preset');
  localStorage.removeItem('agent-local-model-id');
  localStorage.removeItem('agent-local-model-url');
  localStorage.removeItem('agent-local-model-lib');
  localStorage.removeItem('agent-panel-gguf-url');
  localStorage.removeItem('agent-writing-endpoint');
  localStorage.removeItem('agent_conversation_saving_v2');
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.dispatchEvent(new Event('pagehide'));
  document.body.replaceChildren();
  state.preload.mockReset();
  state.dispose.mockClear();
  state.actionDispose.mockClear();
  state.progress.length = 0;
  state.ready = false;
  state.loadedSources.length = 0;
  localStorage.removeItem('agent-model-cache-catalog-v1');
  state.conversations = undefined;
  state.conversationRepository = undefined;
  state.nativeEndpoint = false;
  state.cached = false;
  state.cacheChecks.mockClear();
  state.cachedModel = 'Qwen3-4B-q4f16_1-MLC';
  state.cpuCached = false;
  state.editorKind = 'word';
  state.deleteCache.mockReset().mockResolvedValue(undefined);
  state.readonly = false;
  state.unavailable = undefined;
  state.activeBackend = undefined;
  state.stalled = false;
  state.queueStream = undefined;
  state.generate.mockReset();
  state.toolPlan.mockReset();
  state.readAnswer.mockReset().mockResolvedValue('120');
  state.directTaskAnswer = undefined;
  state.actualDocumentTask = false;
  state.toolContext = 'slide';
  state.apply.mockClear();
  state.routing.mockReset();
  state.semanticResponse = undefined;
  state.pdfEffect = undefined;
  state.semanticGate = undefined;
  state.structuredStream = undefined;
  state.targetCurrent = true;
  state.writing.mockReset();
  state.editorReady = true;
  state.source = '';
  state.readText = undefined;
  state.editorReady = false;
  state.backend = undefined;
  state.usage = undefined;
  vi.useRealTimers();
});

/**
 * Browser-local writing is opt-in: the engines never passed seven-language
 * quality acceptance, so a document write needs the explicit consent that the
 * writing-destination settings block persists. Writing cases call this first.
 */
export function allowBrowserLocalWriting(): void {
  localStorage.setItem(
    'agent-writing-endpoint',
    JSON.stringify({
      version: 1,
      kind: 'loopback',
      baseUrl: '',
      model: '',
      preference: 'device-first',
      localWritingConsent: true,
    }),
  );
}

export function enterQueueDraft(panel: HTMLElement, text: string): void {
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

export function delayedConversationRepository() {
  const id = '11111111-1111-4111-8111-111111111111';
  const saved: import('../../../lib/agent-plugin/ui/conversation-db').StoredConversations = {
    version: 1,
    revision: 1,
    activeId: id,
    sessions: [
      { id, title: 'Saved chat', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: 'Saved chat' }] },
    ],
  };
  let finish!: (value: typeof saved) => void;
  const repository = {
    load: vi.fn(
      () =>
        new Promise<typeof saved>((resolve) => {
          finish = resolve;
        }),
    ),
    save: vi.fn(
      async (_data: import('../../../lib/agent-plugin/ui/conversation-db').ConversationData, revision: number) =>
        revision + 1,
    ),
    clear: vi.fn(async () => 2),
  };
  state.conversationRepository = repository;
  return { id, repository, finish: () => finish(saved) };
}

export {
  state,
  createAgentPanel,
  setAgentPanelOpen,
  t,
  getEndpointKey,
  WllamaProvider,
  AgentChatController,
  createHistoryStorage,
  ChatView,
  RequestQueue,
  rememberModelSource,
};
