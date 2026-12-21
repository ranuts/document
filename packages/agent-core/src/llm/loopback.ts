import { type OpenAICompletion, parseOpenAIResponse } from './openai-format';
import { fetchOpenAIStream } from './openai-stream';
import { fetchProviderJson, type ProviderHttpOptions } from './provider-http';
import { assertStreamRecord, fetchProviderStream } from './provider-stream';
import type { LLMMessage, LLMResponse, LLMToolDef, LocalLLMProvider } from './types';

function isFallbackHttpStatus(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  const status = (error as { status?: unknown }).status;
  return status === 404 || status === 405;
}

function isSchemaUnsupportedStatus(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  const status = (error as { status?: unknown }).status;
  return status === 400 || status === 422;
}

export function validateLoopbackUrl(value: string): string {
  const url = new URL(value);
  const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (normalizedPath !== '/' && normalizedPath !== '/v1')
  )
    throw new Error('Invalid loopback service origin');
  return url.origin;
}
export interface LoopbackProviderOptions extends ProviderHttpOptions {
  model: string;
  baseUrl?: string;
}
/** Explicit opt-in native service. Never downloads models or follows redirects. */
export class LoopbackProvider implements LocalLLMProvider {
  readonly name = 'loopback';
  private readonly origin: string;
  private readonly lifetime = new AbortController();
  private ready = false;
  private protocol: 'ollama' | 'openai' = 'ollama';
  private loading?: Promise<void>;
  constructor(private readonly options: LoopbackProviderOptions) {
    this.origin = validateLoopbackUrl(options.baseUrl ?? 'http://localhost:11434');
    if (!options.model.trim()) throw new Error('A local model name is required');
  }
  isReady(): boolean {
    return this.ready && !this.lifetime.signal.aborted;
  }
  preload(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.reject(this.lifetime.signal.reason);
    if (this.isReady()) return Promise.resolve();
    return (this.loading ??= this.check().finally(() => {
      this.loading = undefined;
    }));
  }
  private async requestUrl(url: string, body?: object, signal?: AbortSignal): Promise<unknown> {
    return fetchProviderJson(
      'Local service',
      url,
      {
        method: body ? 'POST' : 'GET',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]),
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      },
      this.options,
    ).catch((error: unknown) => {
      if (error instanceof Error && 'status' in error) error.message = 'Local service request failed';
      throw error;
    });
  }

  private request(path: string, body?: object, signal?: AbortSignal): Promise<unknown> {
    return this.requestUrl(this.origin + '/api/' + path, body, signal);
  }

  private async check(): Promise<void> {
    let tryOpenAI = false;
    try {
      const result = (await this.request('tags')) as { models?: Array<{ name?: string }> } | null;
      if (Array.isArray(result?.models)) {
        if (!result.models.some((model) => model?.name === this.options.model))
          throw new Error('Local model is not installed');
        this.protocol = 'ollama';
      } else {
        tryOpenAI = true;
      }
    } catch (error) {
      if (!isFallbackHttpStatus(error)) throw error;
      tryOpenAI = true;
    }
    if (tryOpenAI) {
      const result = (await this.requestUrl(this.origin + '/v1/models')) as {
        data?: Array<{ id?: string }>;
      } | null;
      if (!Array.isArray(result?.data) || !result.data.some((model) => model?.id === this.options.model))
        throw new Error('Local model is not installed');
      this.protocol = 'openai';
    }
    this.lifetime.signal.throwIfAborted();
    this.ready = true;
  }
  async dispose(): Promise<void> {
    this.ready = false;
    this.lifetime.abort(new DOMException('Local service disconnected', 'AbortError'));
  }
  chat(messages: LLMMessage[], tools: LLMToolDef[], signal?: AbortSignal): Promise<LLMResponse> {
    if (tools.length) return Promise.reject(new Error('Local service cannot execute editor tools'));
    return this.generate(messages, undefined, signal);
  }
  chatStream(
    messages: LLMMessage[],
    tools: LLMToolDef[],
    onDelta: (text: string) => void,
    signal?: AbortSignal,
  ): Promise<LLMResponse> {
    if (tools.length) return Promise.reject(new Error('Local service cannot execute editor tools'));
    return this.generate(messages, undefined, signal, onDelta);
  }
  generateJSON(messages: LLMMessage[], schema: Record<string, unknown>, signal?: AbortSignal): Promise<LLMResponse> {
    return this.generate(messages, schema, signal);
  }
  private async generate(
    messages: LLMMessage[],
    schema?: Record<string, unknown>,
    signal?: AbortSignal,
    onDelta?: (text: string) => void,
  ): Promise<LLMResponse> {
    if (!this.isReady()) throw new Error('Connect the local model first');
    if (this.protocol === 'openai') return this.generateOpenAI(messages, schema, signal, onDelta);
    // Translate completed host tool exchanges to Ollama's documented chat history.
    const names = new Map<string, string>();
    const nativeMessages: Array<Record<string, unknown>> = [];
    for (const message of messages) {
      if (typeof message.content === 'string') {
        nativeMessages.push({ role: message.role, content: message.content });
        continue;
      }
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n');
      const calls = message.content.filter((block) => block.type === 'tool_use');
      if (calls.length) {
        for (const call of calls) names.set(call.id, call.name);
        nativeMessages.push({
          role: 'assistant',
          content: text,
          tool_calls: calls.map((call, index) => ({
            type: 'function',
            function: { index, name: call.name, arguments: call.input },
          })),
        });
      } else if (text) nativeMessages.push({ role: message.role, content: text });
      for (const block of message.content) {
        if (block.type !== 'tool_result') continue;
        const name = names.get(block.toolUseId);
        if (!name) throw new Error('Unmatched local service tool result');
        nativeMessages.push({ role: 'tool', tool_name: name, content: block.content });
      }
    }
    if (onDelta) {
      let text = '';
      let finish: string | undefined;
      const record = (value: unknown) => {
        assertStreamRecord('Local service', value);
        const data = value as {
          done?: boolean;
          done_reason?: string;
          message?: { content?: string; tool_calls?: unknown[] };
        };
        if (data.message?.tool_calls?.length) throw new Error('Unexpected local service tool response');
        const piece = data.message?.content;
        if (piece !== undefined && typeof piece !== 'string') throw new Error('Invalid local service stream');
        if (piece) {
          text += piece;
          onDelta(piece);
        }
        if (data.done === true) {
          finish = data.done_reason ?? 'stop';
          return false;
        }
      };
      await fetchProviderStream(
        'Local service',
        this.origin + '/api/chat',
        {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.options.model, messages: nativeMessages, stream: true }),
        },
        this.options,
        'ndjson',
        record,
        (value) => {
          record(value);
        },
      );
      if (!finish) throw new Error('Incomplete local service stream');
      return {
        text,
        toolCalls: [],
        stopReason: finish === 'length' ? 'max_tokens' : finish,
        assistant: { role: 'assistant', content: text },
      };
    }
    const ollamaBody = (includeThink: boolean) => ({
      model: this.options.model,
      messages: nativeMessages,
      stream: false,
      ...(schema ? { format: schema, ...(includeThink ? { think: false } : {}), options: { temperature: 0 } } : {}),
    });
    let result: {
      done?: boolean;
      done_reason?: string;
      message?: { content?: string; tool_calls?: unknown[] };
      error?: unknown;
    } | null;
    if (schema) {
      try {
        result = (await this.request('chat', ollamaBody(true), signal)) as typeof result;
      } catch (error) {
        if (!isSchemaUnsupportedStatus(error)) throw error;
        // Non-thinking Ollama models and older Ollama builds reject `think: false` with 400.
        result = (await this.request('chat', ollamaBody(false), signal)) as typeof result;
      }
    } else {
      result = (await this.request('chat', ollamaBody(false), signal)) as typeof result;
    }
    if (
      result?.error ||
      result?.done !== true ||
      typeof result.message?.content !== 'string' ||
      result.message.tool_calls?.length
    )
      throw new Error('Incomplete local service response');
    return {
      text: result.message.content,
      toolCalls: [],
      stopReason: result.done_reason ?? 'stop',
      assistant: { role: 'assistant', content: result.message.content },
    };
  }

  private async generateOpenAI(
    messages: LLMMessage[],
    schema?: Record<string, unknown>,
    signal?: AbortSignal,
    onDelta?: (text: string) => void,
  ): Promise<LLMResponse> {
    const openAIMessages: Array<Record<string, unknown>> = [];
    const seenToolIds = new Set<string>();
    for (const message of messages) {
      if (typeof message.content === 'string') {
        openAIMessages.push({ role: message.role, content: message.content });
        continue;
      }
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n');
      const calls = message.content.filter((block) => block.type === 'tool_use');
      if (calls.length) {
        for (const call of calls) seenToolIds.add(call.id);
        openAIMessages.push({
          role: 'assistant',
          content: text || null,
          tool_calls: calls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.input) },
          })),
        });
      } else if (text) openAIMessages.push({ role: message.role, content: text });
      for (const block of message.content) {
        if (block.type !== 'tool_result') continue;
        if (!seenToolIds.has(block.toolUseId)) throw new Error('Unmatched local service tool result');
        openAIMessages.push({ role: 'tool', tool_call_id: block.toolUseId, content: block.content });
      }
    }
    const combinedSignal = AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]);
    if (onDelta) {
      return fetchOpenAIStream(
        'Local service',
        this.origin + '/v1/chat/completions',
        {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          signal: combinedSignal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.options.model, messages: openAIMessages, stream: true }),
        },
        this.options,
        onDelta,
      );
    }
    const requestBody = (format?: Record<string, unknown>) => ({
      model: this.options.model,
      messages: openAIMessages,
      stream: false,
      ...(format ? { response_format: format } : {}),
    });
    let result: OpenAICompletion | null;
    if (schema) {
      try {
        result = (await this.requestUrl(
          this.origin + '/v1/chat/completions',
          requestBody({
            type: 'json_schema',
            json_schema: { name: 'response', schema, strict: true },
          }),
          signal,
        )) as OpenAICompletion | null;
      } catch (error) {
        if (!isSchemaUnsupportedStatus(error)) throw error;
        // Some local OpenAI-compatible servers reject root oneOf/anyOf or strict
        // json_schema; fall back to json_object and rely on strict client parsing.
        result = (await this.requestUrl(
          this.origin + '/v1/chat/completions',
          requestBody({ type: 'json_object' }),
          signal,
        )) as OpenAICompletion | null;
      }
    } else {
      result = (await this.requestUrl(
        this.origin + '/v1/chat/completions',
        requestBody(),
        signal,
      )) as OpenAICompletion | null;
    }
    if (!result || !Array.isArray(result.choices) || !result.choices.length)
      throw new Error('Incomplete local service response');
    const parsed = parseOpenAIResponse(result);
    if (parsed.toolCalls.length) throw new Error('Unexpected local service tool response');
    return parsed;
  }
}
