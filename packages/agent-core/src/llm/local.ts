import type { RuntimeAssetPreparation } from './runtime-assets';
import type { LLMMessage, LLMResponse, LLMToolDef, LocalLLMProvider } from './types';
import { WebLLMProvider, type WebLLMProviderOptions } from './webllm';
import { normalizeGenerationOptions, type GenerationOptions, type GenerationSettings } from './generation';

function localResponse(response: LLMResponse): LLMResponse {
  if (response.toolCalls.length)
    throw new Error('Local inference cannot invoke editor tools; review a text proposal instead');
  return response;
}

export async function detectGPUAdapter(): Promise<boolean> {
  const gpu = typeof navigator === 'undefined' ? undefined : navigator.gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

export interface LocalInferenceOptions {
  prepareRuntimeAssets?: RuntimeAssetPreparation;
  generation?: GenerationOptions;
  webllm?: WebLLMProviderOptions;
  /** Host integrations can provide local implementations of the lifecycle interface. */
  gpu?: () => LocalLLMProvider;
  detectGPU?: () => Promise<boolean>;
  onBackend?: (backend: 'webllm') => void;
}

/** Local-only WebGPU (WebLLM) provider wrapper. Never replays an in-flight generation. */
export class LocalInferenceProvider implements LocalLLMProvider {
  readonly name = 'local';
  private active?: LocalLLMProvider;
  private candidate?: LocalLLMProvider;
  private loading?: Promise<void>;
  private lifetime = new AbortController();
  private selected?: 'webllm';
  private generation: GenerationSettings;

  constructor(private readonly options: LocalInferenceOptions = {}) {
    this.generation = normalizeGenerationOptions(options.generation);
  }
  setGenerationOptions(options: GenerationOptions): void {
    this.generation = normalizeGenerationOptions(options);
    this.active?.setGenerationOptions?.(this.generation);
    this.candidate?.setGenerationOptions?.(this.generation);
  }

  get backend(): 'webllm' | undefined {
    return this.selected;
  }

  isReady(): boolean {
    return !this.lifetime.signal.aborted && !!this.active?.isReady();
  }

  hasExactContextBudget(): boolean {
    return this.isReady() && !!this.active?.hasExactContextBudget?.();
  }

  preload(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.reject(this.lifetime.signal.reason);
    if (this.isReady()) return Promise.resolve();
    if (!this.loading) {
      this.loading = this.load().finally(() => {
        this.loading = undefined;
      });
    }
    return this.loading;
  }

  private async load(): Promise<void> {
    const signal = this.lifetime.signal;
    if (this.active) {
      const previous = this.active;
      this.active = undefined;
      this.selected = undefined;
      await previous.dispose();
    }
    let hasGPU = false;
    try {
      hasGPU = await (this.options.detectGPU ?? detectGPUAdapter)();
    } catch {
      hasGPU = false;
    }
    signal.throwIfAborted();
    if (!hasGPU) {
      throw new Error(
        'WebGPU is not available on this device; connect a local Ollama service or configure a cloud API endpoint',
      );
    }
    let provider: LocalLLMProvider | undefined;
    try {
      provider =
        this.options.gpu?.() ??
        new WebLLMProvider({
          ...this.options.webllm,
          prepareRuntimeAssets: this.options.prepareRuntimeAssets ?? this.options.webllm?.prepareRuntimeAssets,
          generation: this.generation,
          chatOnly: true,
        });
      this.candidate = provider;
      this.options.onBackend?.('webllm');
      await provider.preload();
      signal.throwIfAborted();
      if (!provider.isReady()) throw new Error('webllm initialization completed without a ready engine');
      this.active = provider;
      this.selected = 'webllm';
      return;
    } catch (error) {
      // dispose() owns the candidate when it cancels an in-flight load.
      if (this.candidate === provider) {
        this.candidate = undefined;
        try {
          await provider?.dispose();
        } catch (cleanupError) {
          signal.throwIfAborted();
          throw new AggregateError([error, cleanupError], 'Local engine cleanup failed');
        }
      }
      signal.throwIfAborted();
      if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError') throw error;
      throw new AggregateError([error], `Local AI could not initialize: ${String(error)}`);
    } finally {
      if (this.candidate === provider) this.candidate = undefined;
    }
  }

  async dispose(): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    const provider = this.active ?? this.candidate;
    this.active = this.candidate = undefined;
    this.selected = undefined;
    await provider?.dispose();
  }

  private requireReady(signal?: AbortSignal): LocalLLMProvider {
    signal?.throwIfAborted();
    this.lifetime.signal.throwIfAborted();
    if (!this.isReady()) throw new Error('Load the local model before sending');
    return this.active!;
  }

  chat(messages: LLMMessage[], _tools: LLMToolDef[], signal?: AbortSignal): Promise<LLMResponse> {
    try {
      return this.requireReady(signal).chat(messages, [], signal).then(localResponse);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  generateJSON(messages: LLMMessage[], schema: Record<string, unknown>, signal?: AbortSignal): Promise<LLMResponse> {
    try {
      const provider = this.requireReady(signal);
      return (
        provider.generateJSON ? provider.generateJSON(messages, schema, signal) : provider.chat(messages, [], signal)
      ).then(localResponse);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  chatStream(
    messages: LLMMessage[],
    _tools: LLMToolDef[],
    onDelta: (text: string) => void,
    signal?: AbortSignal,
  ): Promise<LLMResponse> {
    try {
      const provider = this.requireReady(signal);
      if (provider.chatStream) return provider.chatStream(messages, [], onDelta, signal).then(localResponse);
      return provider.chat(messages, [], signal).then((result) => {
        localResponse(result);
        onDelta(result.text);
        return result;
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }

  generateJSONStream(
    messages: LLMMessage[],
    schema: Record<string, unknown>,
    onDelta: (text: string) => void,
    signal?: AbortSignal,
  ): Promise<LLMResponse> {
    try {
      const provider = this.requireReady(signal);
      if (provider.generateJSONStream)
        return provider.generateJSONStream(messages, schema, onDelta, signal).then(localResponse);
      return this.generateJSON(messages, schema, signal);
    } catch (error) {
      return Promise.reject(error);
    }
  }
}
