// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { detectGPUAdapter, LocalInferenceProvider } from '../../packages/agent-core/src/llm/local';
import type { LLMResponse, LocalLLMProvider } from '../../packages/agent-core/src/llm/types';

function engine(name: string, load: () => Promise<void> = async () => {}) {
  let ready = false;
  const reply = {
    text: '你好',
    toolCalls: [],
    stopReason: 'stop',
    assistant: { role: 'assistant', content: '你好' },
  } as const;
  return {
    name,
    isReady: () => ready,
    preload: vi.fn(async () => {
      await load();
      ready = true;
    }),
    dispose: vi.fn(async () => {
      ready = false;
    }),
    chat: vi.fn(async (): Promise<LLMResponse> => ({ ...reply, toolCalls: [] })),
    chatStream: vi.fn(async (_messages, _tools, delta) => {
      delta('你好');
      return { ...reply, toolCalls: [] };
    }),
  } satisfies LocalLLMProvider;
}

it('delegates JSON streaming to WebLLM when WebGPU is available', async () => {
  const raw = '{"text":"Hello"}';
  const generateJSONStream = vi.fn<NonNullable<LocalLLMProvider['generateJSONStream']>>(
    async (_messages, _schema, delta) => {
      delta(raw);
      return { text: raw, toolCalls: [], stopReason: 'stop', assistant: { role: 'assistant', content: raw } };
    },
  );
  const active = { ...engine('webllm'), generateJSONStream };
  const provider = new LocalInferenceProvider({
    detectGPU: async () => true,
    gpu: () => active,
  });
  await provider.preload();
  const delta = vi.fn();
  const schema = { type: 'object' };
  const abort = new AbortController();
  expect((await provider.generateJSONStream([], schema, delta, abort.signal)).text).toBe(raw);
  expect(generateJSONStream).toHaveBeenCalledWith([], schema, delta, abort.signal);
  expect(delta).toHaveBeenCalledWith(raw);
  abort.abort();
  await expect(provider.generateJSONStream([], schema, delta, abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(generateJSONStream).toHaveBeenCalledOnce();
  await provider.dispose();
});

it('rejects clearly when no WebGPU adapter exists without loading GPU', async () => {
  const gpu = engine('webllm');
  const provider = new LocalInferenceProvider({ detectGPU: async () => false, gpu: () => gpu });
  await expect(provider.chat([], [])).rejects.toThrow(/load/i);
  await expect(provider.preload()).rejects.toThrow(/WebGPU/i);
  expect(provider.backend).toBeUndefined();
  expect(gpu.preload).not.toHaveBeenCalled();
});

it('rejects clearly if GPU adapter detection throws', async () => {
  const provider = new LocalInferenceProvider({
    detectGPU: async () => {
      throw new Error('adapter denied');
    },
  });
  await expect(provider.preload()).rejects.toThrow(/WebGPU/i);
  expect(provider.isReady()).toBe(false);
});

it.each([true, false])(
  'does not initialize backend after cancellation during adapter detection (%s)',
  async (available) => {
    let finish!: (value: boolean) => void;
    const gpu = vi.fn(() => engine('webllm'));
    const provider = new LocalInferenceProvider({
      detectGPU: () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
      gpu,
    });
    const pending = provider.preload();
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await provider.dispose();
    finish(available);
    await rejected;
    expect(gpu).not.toHaveBeenCalled();
    expect(provider.backend).toBeUndefined();
    expect(provider.isReady()).toBe(false);
    await expect(provider.preload()).rejects.toMatchObject({ name: 'AbortError' });
  },
);

it('releases a failed GPU and shares concurrent initialization', async () => {
  const order: string[] = [];
  const gpu = engine('webllm', async () => {
    order.push('gpu');
    throw new Error('GPU lost');
  });
  gpu.dispose.mockImplementation(async () => {
    order.push('release');
  });
  const provider = new LocalInferenceProvider({ detectGPU: async () => true, gpu: () => gpu });
  const results = await Promise.allSettled([provider.preload(), provider.preload()]);
  expect(results.every((r) => r.status === 'rejected')).toBe(true);
  expect(order).toEqual(['gpu', 'release']);
  expect(provider.backend).toBeUndefined();
});

it('propagates AbortError on disposal while GPU loading is pending', async () => {
  let reject!: (error: Error) => void;
  const gpu = engine(
    'webllm',
    () =>
      new Promise<void>((_resolve, fail) => {
        reject = fail;
      }),
  );
  const provider = new LocalInferenceProvider({ detectGPU: async () => true, gpu: () => gpu });
  const loading = provider.preload();
  const rejected = expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(gpu.preload).toHaveBeenCalled());
  await provider.dispose();
  reject(new Error('load cancelled'));
  await rejected;
  expect(provider.isReady()).toBe(false);
});

it('propagates initialization AbortError directly', async () => {
  const gpu = engine('webllm', async () => {
    throw new DOMException('Stopped', 'AbortError');
  });
  const provider = new LocalInferenceProvider({ detectGPU: async () => true, gpu: () => gpu });
  await expect(provider.preload()).rejects.toMatchObject({ name: 'AbortError' });
});

it('reports GPU failure and permits explicit retry with fresh candidates', async () => {
  const provider = new LocalInferenceProvider({
    detectGPU: async () => true,
    gpu: () =>
      engine('webllm', async () => {
        throw new Error('GPU failed');
      }),
  });
  await expect(provider.preload()).rejects.toMatchObject({
    errors: [expect.objectContaining({ message: 'GPU failed' })],
  });
  await expect(provider.preload()).rejects.toBeInstanceOf(AggregateError);
  expect(provider.isReady()).toBe(false);
});

it('does not expose tools during streaming', async () => {
  const gpu = engine('webllm');
  gpu.chatStream.mockImplementation(async (_messages, tools, delta) => {
    expect(tools).toEqual([]);
    delta('partial');
    throw new Error('worker lost');
  });
  const provider = new LocalInferenceProvider({ detectGPU: async () => true, gpu: () => gpu });
  await provider.preload();
  const delta = vi.fn();
  await expect(provider.chatStream([], [{ name: 'write', description: '', inputSchema: {} }], delta)).rejects.toThrow(
    'worker lost',
  );
  expect(delta.mock.calls).toEqual([['partial']]);
});

it('requires an actual GPU adapter rather than the presence of navigator.gpu', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  try {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => null } });
    expect(await detectGPUAdapter()).toBe(false);
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({}) } });
    expect(await detectGPUAdapter()).toBe(true);
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: {
        requestAdapter: async () => {
          throw new Error('denied');
        },
      },
    });
    expect(await detectGPUAdapter()).toBe(false);
  } finally {
    if (original) Object.defineProperty(navigator, 'gpu', original);
    else Reflect.deleteProperty(navigator, 'gpu');
  }
});

it('can recover from initialization failure on an explicit retry', async () => {
  let attempts = 0;
  const provider = new LocalInferenceProvider({
    detectGPU: async () => true,
    gpu: () =>
      engine('webllm', async () => {
        if (++attempts === 1) throw new Error('temporary storage error');
      }),
  });
  await expect(provider.preload()).rejects.toBeInstanceOf(AggregateError);
  await provider.preload();
  expect((await provider.chat([], [])).text).toBe('你好');
});

it('rejects unsolicited native tool calls from a local engine', async () => {
  const gpu = engine('webllm');
  gpu.chat.mockResolvedValue({
    text: '',
    toolCalls: [{ id: 'bad', name: 'insert_text', input: { text: 'unreviewed edit' } }],
    stopReason: 'tool_use',
    assistant: { role: 'assistant', content: '' },
  });
  const provider = new LocalInferenceProvider({ detectGPU: async () => true, gpu: () => gpu });
  await provider.preload();
  await expect(provider.chat([], [])).rejects.toThrow(/tool/i);
});

it('delegates measured-budget capability only to its ready active engine', async () => {
  const gpu = { ...engine('webllm'), hasExactContextBudget: () => true };
  const provider = new LocalInferenceProvider({ detectGPU: async () => true, gpu: () => gpu });
  expect(provider.hasExactContextBudget()).toBe(false);
  await provider.preload();
  expect(provider.hasExactContextBudget()).toBe(true);
  await provider.dispose();
  expect(provider.hasExactContextBudget()).toBe(false);
});
