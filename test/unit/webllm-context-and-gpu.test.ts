// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkWebGPUSupport,
  MIN_WEBGPU_BUFFER_BYTES,
  WebLLMProvider,
  type WebLLMEngine,
} from '@ranuts/agent-core/llm/webllm';
import type { LLMMessage } from '@ranuts/agent-core/llm/types';

function mockStreamEngine(captured: Array<Record<string, unknown>>): WebLLMEngine {
  return {
    chat: {
      completions: {
        create: vi.fn(async (body: Record<string, unknown>) => {
          captured.push(body);
          return (async function* () {
            yield { choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] };
          })();
        }),
      },
    },
  };
}

describe('WebLLMProvider historical thinking stripping', () => {
  it('strips long <think> blocks in chat while preserving short/empty markers to protect KV-cache prefixes', async () => {
    const captured: Array<Record<string, unknown>> = [];
    const provider = new WebLLMProvider({ engine: mockStreamEngine(captured), chatOnly: true });
    const longThought = 'step-by-step reasoning '.repeat(8);
    const history: LLMMessage[] = [
      { role: 'user', content: 'Summarize section 1' },
      { role: 'assistant', content: `<think>${longThought}</think>\nSection 1 covers setup.` },
      { role: 'assistant', content: `<think>${longThought}</think>` },
      { role: 'assistant', content: '<think>\n\n</think>\nShort-marker reply.' },
      { role: 'user', content: 'Now translate it' },
    ];

    await provider.chat(history, []);

    const sent = captured[0].messages as Array<{ role: string; content: string }>;
    const assistants = sent.filter((m) => m.role === 'assistant');
    expect(assistants).toEqual([
      { role: 'assistant', content: 'Section 1 covers setup.' },
      { role: 'assistant', content: '<think>\n\n</think>\nShort-marker reply.' },
    ]);
    expect(history[1].content).toBe(`<think>${longThought}</think>\nSection 1 covers setup.`);
  });

  it('strips any leading <think> block in generateJSON where the system prompt already resets KV cache', async () => {
    const captured: Array<Record<string, unknown>> = [];
    const provider = new WebLLMProvider({ engine: mockStreamEngine(captured), chatOnly: true });
    const history: LLMMessage[] = [
      { role: 'user', content: 'Draft' },
      { role: 'assistant', content: '<think>drafting</think>Hello' },
      { role: 'user', content: 'Classify' },
    ];

    await provider.generateJSON(history, { type: 'object' });

    const sent = captured[0].messages as Array<{ role: string; content: string }>;
    const assistants = sent.filter((m) => m.role === 'assistant');
    expect(assistants).toEqual([{ role: 'assistant', content: 'Hello' }]);
  });

  it('applies Qwen3 non-thinking system prompt and sampling temperature to Qwen3.5 models too', async () => {
    const captured: Array<Record<string, unknown>> = [];
    const provider = new WebLLMProvider({
      model: 'Qwen3.5-4B-q4f16_1-MLC',
      engine: mockStreamEngine(captured),
      chatOnly: true,
      generation: { temperature: 0.6 },
    });

    await provider.chat([{ role: 'user', content: 'Hi' }], []);
    await provider.generateJSON([{ role: 'user', content: 'Classify' }], { type: 'object' });

    const chatMessages = captured[0].messages as Array<{ role: string; content: string }>;
    expect(chatMessages[0].content).toContain('/no_think');
    expect(captured[0].extra_body).toEqual({ enable_thinking: false });
    expect(captured[1].temperature).toBe(0.6);
  });
});

describe('checkWebGPUSupport buffer limit guard', () => {
  const originalGpu = Object.getOwnPropertyDescriptor(globalThis.navigator, 'gpu');

  afterEach(() => {
    if (originalGpu) Object.defineProperty(globalThis.navigator, 'gpu', originalGpu);
    else Reflect.deleteProperty(globalThis.navigator, 'gpu');
  });

  function setAdapter(adapter: unknown): void {
    Object.defineProperty(globalThis.navigator, 'gpu', {
      configurable: true,
      value: { requestAdapter: async () => adapter },
    });
  }

  it('rejects adapters whose maxBufferSize or maxStorageBufferBindingSize is below the minimum', async () => {
    setAdapter({
      features: new Set(['shader-f16']),
      limits: { maxBufferSize: MIN_WEBGPU_BUFFER_BYTES - 1, maxStorageBufferBindingSize: MIN_WEBGPU_BUFFER_BYTES },
    });
    await expect(checkWebGPUSupport('Qwen3-4B-q4f16_1-MLC')).rejects.toThrow(/buffer limits/i);

    setAdapter({
      features: new Set(['shader-f16']),
      limits: { maxBufferSize: MIN_WEBGPU_BUFFER_BYTES, maxStorageBufferBindingSize: MIN_WEBGPU_BUFFER_BYTES - 1 },
    });
    await expect(checkWebGPUSupport('Qwen3-4B-q4f16_1-MLC')).rejects.toThrow(/buffer limits/i);
  });

  it('accepts adapters with sufficient limits or omitted limits metadata', async () => {
    setAdapter({
      features: new Set(['shader-f16']),
      limits: { maxBufferSize: MIN_WEBGPU_BUFFER_BYTES, maxStorageBufferBindingSize: MIN_WEBGPU_BUFFER_BYTES },
    });
    await expect(checkWebGPUSupport('Qwen3-4B-q4f16_1-MLC')).resolves.toBeUndefined();

    setAdapter({ features: new Set(['shader-f16']) });
    await expect(checkWebGPUSupport('Qwen3-4B-q4f16_1-MLC')).resolves.toBeUndefined();
  });
});
