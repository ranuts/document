// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { listEndpointModels } from '../../packages/agent-core/src/llm/endpoint';
import { LoopbackProvider, validateLoopbackUrl } from '../../packages/agent-core/src/llm/loopback';
import { createProvider } from '../../packages/agent-core/src/llm/factory';
it('is reachable through the factory, which requires an explicit model', () => {
  // Imported from src rather than the built package so the assertion cannot pass
  // against a stale dist build.
  expect(createProvider('loopback', { model: 'qwen3:8b' }).name).toBe('loopback');
  expect(() => createProvider('loopback')).toThrow('A local model name is required');
  expect(() => createProvider('loopback', { model: '  ' })).toThrow('A local model name is required');
});
it('accepts only explicit loopback origins without credentials or query data', () => {
  expect(validateLoopbackUrl('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434');
  expect(validateLoopbackUrl('http://[::1]:11434')).toBe('http://[::1]:11434');
  expect(validateLoopbackUrl('http://localhost:1234/v1')).toBe('http://localhost:1234');
  expect(validateLoopbackUrl('http://127.0.0.1:8080/v1/')).toBe('http://127.0.0.1:8080');
  for (const value of [
    'https://example.com',
    'http://192.168.1.2',
    'http://localhost.evil.test',
    'http://user:secret@localhost',
    'http://localhost/?token=secret',
    'file:///tmp/model',
    'http://localhost/api',
  ])
    expect(() => validateLoopbackUrl(value)).toThrow();
});
it('requires an installed model before becoming ready', async () => {
  const provider = new LoopbackProvider({
    model: 'missing',
    fetchImpl: async () => Response.json({ models: [{ name: 'available' }] }),
  });
  expect(provider.isReady()).toBe(false);
  await expect(provider.preload()).rejects.toThrow();
  expect(provider.isReady()).toBe(false);
});
it('sends a schema through the native API without credentials and returns completed text', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const provider = new LoopbackProvider({
    model: 'local:latest',
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return url.endsWith('/tags')
        ? Response.json({ models: [{ name: 'local:latest' }] })
        : Response.json({ done: true, done_reason: 'stop', message: { content: '{"text":"hello"}' } });
    },
  });
  await provider.preload();
  const result = await provider.generateJSON([{ role: 'user', content: 'source' }], { type: 'object' });
  expect(result.text).toBe('{"text":"hello"}');
  expect(requests[1].url).toBe('http://localhost:11434/api/chat');
  expect(requests[1].init.credentials).toBe('omit');
  expect(requests[1].init.redirect).toBe('error');
  expect(JSON.parse(requests[1].init.body as string)).toMatchObject({
    model: 'local:latest',
    stream: false,
    format: { type: 'object' },
  });
  await provider.dispose();
  expect(provider.isReady()).toBe(false);
  await expect(provider.preload()).rejects.toThrow();
});
it('does not publish readiness when disposal occurs during the connection check', async () => {
  let finish: (value: Response) => void = () => {};
  const provider = new LoopbackProvider({
    model: 'local',
    fetchImpl: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const loading = provider.preload();
  await provider.dispose();
  finish(Response.json({ models: [{ name: 'local' }] }));
  await expect(loading).rejects.toThrow();
  expect(provider.isReady()).toBe(false);
});
it('reports a connection failure instead of publishing readiness', async () => {
  const provider = new LoopbackProvider({
    model: 'local',
    fetchImpl: async () => new Response('nope', { status: 502 }),
  });
  expect(provider.isReady()).toBe(false);
  await expect(provider.preload()).rejects.toThrow('Local service request failed');
  expect(provider.isReady()).toBe(false);
});
it('aborts a connection check that exceeds the timeout', async () => {
  const provider = new LoopbackProvider({
    model: 'local',
    timeoutMs: 20,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  });
  await expect(provider.preload()).rejects.toThrow();
  expect(provider.isReady()).toBe(false);
});
it('cancels generation through the caller signal without publishing a result', async () => {
  const provider = new LoopbackProvider({
    model: 'local',
    fetchImpl: (url, init) =>
      url.endsWith('/tags')
        ? Promise.resolve(Response.json({ models: [{ name: 'local' }] }))
        : new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
  });
  await provider.preload();
  const abort = new AbortController();
  const pending = provider.generateJSON([{ role: 'user', content: 'source' }], { type: 'object' }, abort.signal);
  abort.abort(new DOMException('Stopped', 'AbortError'));
  await expect(pending).rejects.toThrow();
  expect(provider.isReady()).toBe(true);
});
it('refuses editor tools, which a text-only local service cannot execute', async () => {
  const provider = new LoopbackProvider({
    model: 'local',
    fetchImpl: async (url) =>
      url.endsWith('/tags') ? Response.json({ models: [{ name: 'local' }] }) : Response.json({ done: true }),
  });
  await provider.preload();
  await expect(
    provider.chat([{ role: 'user', content: 'hi' }], [{ name: 'set_cell', description: '', inputSchema: {} }]),
  ).rejects.toThrow('Local service cannot execute editor tools');
});
it('rejects a response that never completed', async () => {
  const provider = new LoopbackProvider({
    model: 'local',
    fetchImpl: async (url) =>
      url.endsWith('/tags')
        ? Response.json({ models: [{ name: 'local' }] })
        : Response.json({ done: false, message: { content: '' } }),
  });
  await provider.preload();
  await expect(provider.generateJSON([{ role: 'user', content: 'x' }], { type: 'object' })).rejects.toThrow(
    'Incomplete local service response',
  );
});

it('continues after an editor tool using documented native tool history', async () => {
  let body: unknown;
  const provider = new LoopbackProvider({
    model: 'local',
    fetchImpl: async (url, init) => {
      if (url.endsWith('/tags')) return Response.json({ models: [{ name: 'local' }] });
      body = JSON.parse(init.body as string);
      return Response.json({ done: true, message: { content: 'Done' } });
    },
  });
  await provider.preload();
  await provider.chat(
    [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'one', name: 'fill_series', input: { cell: 'A1' } }] },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 'one', content: '{"verified":true}' }] },
      { role: 'user', content: 'What changed?' },
    ],
    [],
  );
  expect(body).toMatchObject({
    messages: [
      {
        role: 'assistant',
        tool_calls: [{ type: 'function', function: { name: 'fill_series', arguments: { cell: 'A1' } } }],
      },
      { role: 'tool', tool_name: 'fill_series', content: '{"verified":true}' },
      { role: 'user', content: 'What changed?' },
    ],
  });
});

it('retains safe HTTP status without reading provider error bodies', async () => {
  const body = vi.fn();
  const provider = new LoopbackProvider({
    model: 'test',
    fetchImpl: async () => ({ ok: false, status: 503, text: body }) as unknown as Response,
  });
  await expect(provider.preload()).rejects.toMatchObject({ status: 503, message: 'Local service request failed' });
  expect(body).not.toHaveBeenCalled();
});

it('falls back to OpenAI-compatible /v1/models and /v1/chat/completions when /api/tags returns 404', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const provider = new LoopbackProvider({
    model: 'qwen3.5-9b-q4',
    baseUrl: 'http://localhost:1234/v1',
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url.endsWith('/api/tags')) return new Response('Not Found', { status: 404 });
      if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'qwen3.5-9b-q4' }] });
      return Response.json({
        choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
      });
    },
  });
  await provider.preload();
  expect(provider.isReady()).toBe(true);
  const result = await provider.generateJSON([{ role: 'user', content: 'check' }], {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
  });
  expect(result.text).toBe('{"ok":true}');
  expect(requests.map((r) => r.url)).toEqual([
    'http://localhost:1234/api/tags',
    'http://localhost:1234/v1/models',
    'http://localhost:1234/v1/chat/completions',
  ]);
  expect(requests[2].init.credentials).toBe('omit');
  expect(requests[2].init.redirect).toBe('error');
  expect(JSON.parse(requests[2].init.body as string)).toMatchObject({
    model: 'qwen3.5-9b-q4',
    stream: false,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'response',
        strict: true,
        schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      },
    },
  });
});

it('streams SSE deltas from an OpenAI-compatible loopback server', async () => {
  const deltas: string[] = [];
  const encoder = new TextEncoder();
  const provider = new LoopbackProvider({
    model: 'llama-local',
    baseUrl: 'http://127.0.0.1:8080',
    fetchImpl: async (url) => {
      if (url.endsWith('/api/tags')) return new Response('Not Found', { status: 404 });
      if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'llama-local' }] });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n'));
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n'),
          );
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  await provider.preload();
  const res = await provider.chatStream([{ role: 'user', content: 'hi' }], [], (delta) => deltas.push(delta));
  expect(deltas).toEqual(['Hel', 'lo']);
  expect(res.text).toBe('Hello');
  expect(res.stopReason).toBe('stop');
});

it('lists models from /v1/models when a loopback endpoint does not expose /api/tags', async () => {
  const urls: string[] = [];
  const models = await listEndpointModels({ kind: 'loopback', baseUrl: 'http://localhost:8080/v1' }, undefined, {
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.endsWith('/api/tags')) return new Response('Not Found', { status: 404 });
      return Response.json({ data: [{ id: 'model-b' }, { id: 'model-a' }] });
    },
  });
  expect(urls).toEqual(['http://localhost:8080/api/tags', 'http://localhost:8080/v1/models']);
  expect(models).toEqual(['model-a', 'model-b']);
});

it('falls back to /v1/models on 405 or a non-Ollama /api/tags payload', async () => {
  for (const tagsResponse of [() => new Response('Method Not Allowed', { status: 405 }), () => Response.json({})]) {
    const provider = new LoopbackProvider({
      model: 'omlx-model',
      baseUrl: 'http://localhost:8000',
      fetchImpl: async (url) => {
        if (url.endsWith('/api/tags')) return tagsResponse();
        if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'omlx-model' }] });
        return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
      },
    });
    await provider.preload();
    expect(provider.isReady()).toBe(true);
    const res = await provider.chat([{ role: 'user', content: 'ping' }], []);
    expect(res.text).toBe('ok');
  }
});

it('translates tool history and rejects unmatched tool results or unexpected tool calls on OpenAI loopback', async () => {
  let capturedBody: unknown;
  let returnToolCall = false;
  const provider = new LoopbackProvider({
    model: 'llama-local',
    baseUrl: 'http://127.0.0.1:8080',
    fetchImpl: async (url, init) => {
      if (url.endsWith('/api/tags')) return new Response('Not Found', { status: 404 });
      if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'llama-local' }] });
      capturedBody = JSON.parse(init.body as string);
      if (returnToolCall) {
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'c1', type: 'function', function: { name: 'set_cell', arguments: '{}' } }],
              },
              finish_reason: 'tool_calls',
            },
          ],
        });
      }
      return Response.json({ choices: [{ message: { content: 'Done' }, finish_reason: 'stop' }] });
    },
  });
  await provider.preload();
  await provider.chat(
    [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'fill_series', input: { cell: 'A1' } }] },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call_1', content: '{"ok":true}' }] },
      { role: 'user', content: 'Summarize' },
    ],
    [],
  );
  expect(capturedBody).toMatchObject({
    messages: [
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'fill_series', arguments: '{"cell":"A1"}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
      { role: 'user', content: 'Summarize' },
    ],
  });
  await expect(
    provider.chat([{ role: 'user', content: [{ type: 'tool_result', toolUseId: 'unknown', content: 'x' }] }], []),
  ).rejects.toThrow('Unmatched local service tool result');
  returnToolCall = true;
  await expect(provider.chat([{ role: 'user', content: 'hi' }], [])).rejects.toThrow(
    'Unexpected local service tool response',
  );
});
