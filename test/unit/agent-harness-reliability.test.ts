import { describe, expect, it, vi } from 'vitest';
import { runAgent } from '../../packages/agent-core/src/runtime';
import { parseOpenAIResponse } from '../../packages/agent-core/src/llm/openai-format';
import { LoopbackProvider } from '../../packages/agent-core/src/llm/loopback';
import type { LLMProvider, LLMResponse } from '../../packages/agent-core/src/llm/types';
import { getRangeTool, getRangesTool } from '../../lib/agent-plugin/office-tools';
import { getPdfTextTool } from '../../lib/agent-plugin/pdf-tools';
import { getSelectionTool } from '../../lib/agent-plugin/tools';
import { createDocumentAgentTools } from '../../lib/agent-plugin/document-agent-tools';
import { createSchemaTaskProvider } from '../../lib/agent-plugin/document-task';
import type { DocumentToolTarget } from '../../lib/agent-plugin/document-tool-action';

describe('agent harness reliability', () => {
  it('attaches fitResult to get_range, get_ranges, get_pdf_text, and get_selection', () => {
    for (const tool of [getRangeTool, getRangesTool, getPdfTextTool, getSelectionTool]) {
      expect(tool.fitResult).toBeDefined();
      expect(typeof tool.fitResult?.fit).toBe('function');
      expect(typeof tool.fitResult?.minimum).toBe('function');
    }
  });

  it('trips consecutive_errors circuit breaker after maxConsecutiveErrors and resets on success', async () => {
    let turn = 0;
    const provider: LLMProvider = {
      name: 'scripted',
      isReady: () => true,
      chat: async (): Promise<LLMResponse> => {
        turn++;
        if (turn === 1) {
          return {
            text: '',
            toolCalls: [{ id: 'c1', name: 'read', input: { page: 'bad' } }],
            stopReason: 'tool_use',
            assistant: {
              role: 'assistant',
              content: [{ type: 'tool_use', id: 'c1', name: 'read', input: { page: 'bad' } }],
            },
          };
        }
        if (turn === 2) {
          // Self-corrects on turn 2 -> resets consecutive error counter.
          return {
            text: '',
            toolCalls: [{ id: 'c2', name: 'read', input: { page: 1 } }],
            stopReason: 'tool_use',
            assistant: {
              role: 'assistant',
              content: [{ type: 'tool_use', id: 'c2', name: 'read', input: { page: 1 } }],
            },
          };
        }
        // Then fails twice in a row with different invalid inputs -> trips breaker.
        return {
          text: '',
          toolCalls: [{ id: `c${turn}`, name: 'read', input: { page: `bad-${turn}` } }],
          stopReason: 'tool_use',
          assistant: {
            role: 'assistant',
            content: [{ type: 'tool_use', id: `c${turn}`, name: 'read', input: { page: `bad-${turn}` } }],
          },
        };
      },
    };
    const result = await runAgent(provider, 'read pages', {
      maxConsecutiveErrors: 2,
      tools: {
        read: {
          name: 'read',
          description: 'read page',
          readOnlyHint: true,
          inputSchema: {
            type: 'object',
            properties: { page: { type: 'integer', minimum: 1 } },
            required: ['page'],
            additionalProperties: false,
          },
          execute: async ({ page }) => ({ text: `page ${page}` }),
        },
      },
    });
    expect(turn).toBe(4);
    expect(result.stoppedOnLimit).toBe(true);
    expect(result.limitReason).toBe('consecutive_errors');
  });

  it('allows recoverable document tool errors to self-correct while terminating on terminal errors', () => {
    const target: DocumentToolTarget = {
      context: { kind: 'cell' },
      label: 'sheet.xlsx',
      selectedText: '',
      isCurrent: () => true,
      captureAfterOperation: () => target,
    };
    const tools = createDocumentAgentTools({
      target,
      readonly: false,
      review: vi.fn(),
      receipt: vi.fn(),
    });
    const concludes = tools.get_range.concludesTurn as (r: { content: string; isError: boolean }) => boolean;
    expect(concludes({ content: 'Invalid tool arguments: range must be string', isError: true })).toBe(false);
    expect(concludes({ content: 'officeInvalidRange', isError: true })).toBe(false);
    expect(concludes({ content: 'officeInvalidTarget', isError: true })).toBe(false);
    expect(concludes({ content: 'agentPlanExpired', isError: true })).toBe(true);
    expect(concludes({ content: 'agentReadonly', isError: true })).toBe(true);
  });

  it('strips markdown JSON fences in schema mode and lets runAgent return arg errors for self-correction', async () => {
    let callCount = 0;
    const base: LLMProvider = {
      name: 'schema-local',
      isReady: () => true,
      chat: async () => ({
        text: '',
        toolCalls: [],
        stopReason: 'stop',
        assistant: { role: 'assistant', content: '' },
      }),
      generateJSON: async () => {
        callCount++;
        const payload =
          callCount === 1
            ? '```json\n{"kind":"tool","tool":"get_pdf_text","input":{"page":"2"}}\n```'
            : '{"kind":"answer","text":"Recovered on page 2","disposition":"answered"}';
        return {
          text: payload,
          toolCalls: [],
          stopReason: 'stop',
          assistant: { role: 'assistant', content: payload },
        };
      },
    };
    const adapted = createSchemaTaskProvider(base, () => ({
      kind: 'pdf',
      page: 1,
    }));
    const result = await runAgent(adapted, 'read page 2', {
      tools: {
        get_pdf_text: {
          ...getPdfTextTool,
          execute: async () => ({ text: 'ok' }),
        },
      },
    });
    expect(callCount).toBe(2);
    expect(result.text).toBe('Recovered on page 2');
  });

  it('flags malformed OpenAI tool arguments and refuses to execute {} in runAgent', async () => {
    const execute = vi.fn(async () => ({ text: 'should not run' }));
    const parsed = parseOpenAIResponse({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [{ id: 'bad1', type: 'function', function: { name: 'get_pdf_text', arguments: '{"page": 3' } }],
          },
          finish_reason: 'tool_calls',
        },
      ],
    });
    expect(parsed.toolCalls[0].input).toEqual({});
    expect(parsed.toolCalls[0].parseError).toBe('Malformed JSON tool arguments');

    let step = 0;
    const provider: LLMProvider = {
      name: 'openai-mock',
      isReady: () => true,
      chat: async () => {
        step++;
        if (step === 1) return parsed;
        return {
          text: 'fixed',
          toolCalls: [],
          stopReason: 'stop',
          assistant: { role: 'assistant', content: 'fixed' },
        };
      },
    };
    const result = await runAgent(provider, 'read page 3', {
      tools: {
        get_pdf_text: { ...getPdfTextTool, execute },
      },
    });
    expect(execute).not.toHaveBeenCalled();
    expect(result.text).toBe('fixed');
    expect(JSON.stringify(result.messages)).toContain('Invalid tool arguments: Malformed JSON tool arguments');
  });

  it('falls back from json_schema to json_object on HTTP 400 in OpenAI loopback and sends deterministic Ollama options', async () => {
    const openAIBodies: Array<Record<string, unknown>> = [];
    let schemaAttempts = 0;
    const openAIProvider = new LoopbackProvider({
      model: 'qwen3.5-9b',
      baseUrl: 'http://localhost:8080',
      fetchImpl: async (url, init) => {
        if (url.endsWith('/api/tags')) return new Response('Not Found', { status: 404 });
        if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'qwen3.5-9b' }] });
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        openAIBodies.push(body);
        schemaAttempts++;
        if (schemaAttempts === 1) return new Response('Unsupported schema', { status: 400 });
        return Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] });
      },
    });
    await openAIProvider.preload();
    const res = await openAIProvider.generateJSON([{ role: 'user', content: 'test' }], { oneOf: [{ type: 'object' }] });
    expect(res.text).toBe('{"ok":true}');
    expect(openAIBodies).toHaveLength(2);
    expect(openAIBodies[0].response_format).toMatchObject({ type: 'json_schema' });
    expect(openAIBodies[1].response_format).toEqual({ type: 'json_object' });

    let ollamaBody: Record<string, unknown> | undefined;
    const ollamaProvider = new LoopbackProvider({
      model: 'qwen3:8b',
      fetchImpl: async (url, init) => {
        if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'qwen3:8b' }] });
        ollamaBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return Response.json({ done: true, done_reason: 'stop', message: { content: '{"ok":true}' } });
      },
    });
    await ollamaProvider.preload();
    await ollamaProvider.generateJSON([{ role: 'user', content: 'test' }], { type: 'object' });
    expect(ollamaBody).toMatchObject({ think: false, options: { temperature: 0 } });
  });
});
