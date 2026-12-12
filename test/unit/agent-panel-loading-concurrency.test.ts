import {
  state,
  createPreparedPanel,
  activeSession,
  openSession,
  enterQueueDraft,
  createAgentPanel,
  setAgentPanelOpen,
  t,
  AgentChatController,
  RequestQueue,
} from './helpers/agent-panel-loading-harness';
import { expect, it, vi } from 'vitest';

it('pauses the previous conversation on switch and requires Resume on return', async () => {
  state.ready = true;
  const calls: string[] = [];
  state.queueStream = (text, _delta, signal) =>
    new Promise((_resolve, reject) => {
      calls.push(text);
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  const original = activeSession();
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  enterQueueDraft(panel, 'Hi');
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
  openSession(panel, original);
  expect(calls).toHaveLength(1);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
  panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi']));
});

it('preserves a pending original provider binding after switching the selected model', async () => {
  state.ready = true;
  let finish!: () => void;
  const calls: string[] = [];
  state.queueStream = (text) =>
    new Promise((resolve) => {
      calls.push(text);
      finish = resolve;
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  enterQueueDraft(panel, 'Hi');
  const select = panel.querySelector<HTMLElement>('.agent-panel-model')!;
  select.setAttribute('value', 'another-model');
  select.dispatchEvent(new Event('change'));
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
  await vi.waitFor(() => expect(panel.textContent).toContain(t('agentQueueScopeChanged')));
  expect(calls).toHaveLength(1);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
});

it('replaces an actual native-tool review through Refine without overlapping its old submit or applying either proposal', async () => {
  state.nativeEndpoint = true;
  state.editorReady = true;
  state.editorKind = 'slide';
  state.toolContext = 'slide';
  state.toolPlan.mockResolvedValue({ tool: 'add_slide_text', input: { text: 'Replacement' }, readOnly: false });
  const nativeBodies: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.tools?.length) nativeBodies.push(body);
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: body.tools?.length
              ? {
                  content: null,
                  tool_calls: [
                    {
                      id: 'native-review',
                      type: 'function',
                      function: { name: 'add_slide_text', arguments: JSON.stringify({ text: 'Original native' }) },
                    },
                  ],
                }
              : { content: 'connected' },
            finish_reason: body.tools?.length ? 'tool_calls' : 'stop',
          },
        ],
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    const panel = createAgentPanel();
    document.body.append(panel);
    const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
    kind.value = 'openai-compatible';
    kind.dispatchEvent(new Event('change'));
    for (const [selector, value] of [
      ['.agent-panel-endpoint-url', 'https://api.example.com/v1'],
      ['.agent-panel-endpoint-model', 'tool-model'],
      ['.agent-panel-endpoint-key', 'sk-test'],
    ]) {
      const field = panel.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('change'));
    }
    const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
    connect.click();
    await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
    enterQueueDraft(panel, 'Put a title on this slide');
    await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
    enterQueueDraft(panel, 'Hello');
    panel.querySelector<HTMLElement>('.agent-plan-refine')!.click();
    enterQueueDraft(panel, 'Change the suggestion title to Replacement');
    await vi.waitFor(() => expect(panel.querySelectorAll('.agent-plan-preview')).toHaveLength(2));
    expect(state.apply).not.toHaveBeenCalled();
    expect(nativeBodies).toHaveLength(1);
    expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hello');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('waits for a cancelled review Apply to actually settle before Send now starts a model turn', async () => {
  state.ready = true;
  state.toolContext = 'slide';
  state.editorKind = 'slide';
  state.editorReady = true;
  state.toolPlan.mockResolvedValue({ tool: 'add_slide_text', input: { text: 'Draft' }, readOnly: false });
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Add a new text box on the current slide with this exact plain text: Draft');
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
  let finish!: (status: 'verified') => void;
  state.apply.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  enterQueueDraft(panel, 'Hello');
  panel.querySelector<HTMLButtonElement>('.agent-queue-send-now')!.click();
  expect(calls).toEqual([]);
  expect(panel.querySelector('.agent-plan-preview')?.getAttribute('data-state')).toBe('applying');
  finish('verified');
  await vi.waitFor(() => expect(calls).toEqual(['Hello']));
  expect(panel.querySelector('.agent-plan-preview')?.getAttribute('data-state')).toBe('cancelled');
  expect(panel.querySelector('.agent-plan-preview')?.textContent).not.toContain(t('agentPlanVerified'));
  expect(panel.querySelector('.agent-plan-preview')?.textContent).not.toContain(t('agentChangeVerified'));
});

it('keeps a queued request pending through a readiness failure and preserves a different composer draft', async () => {
  state.ready = true;
  const calls: string[] = [];
  let finish!: () => void;
  state.queueStream = (text) =>
    new Promise((resolve) => {
      calls.push(text);
      finish = resolve;
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  enterQueueDraft(panel, 'Hi');
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'A different draft';
  input.dispatchEvent(new Event('input'));
  state.ready = false;
  finish();
  await vi.waitFor(() => expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false));
  expect(calls).toEqual(['Hello']);
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hi');
  expect(input.value).toBe('A different draft');
  state.ready = true;
  panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi']));
  expect(input.value).toBe('A different draft');
});

it('pauses older queued requests after a model failure instead of treating promise resolution as success', async () => {
  state.ready = true;
  let fail!: () => void;
  const calls: string[] = [];
  state.queueStream = (text) =>
    new Promise((_resolve, reject) => {
      calls.push(text);
      fail = () => reject(new Error('Model failed'));
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  enterQueueDraft(panel, 'Hi');
  fail();
  await vi.waitFor(() => expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false));
  enterQueueDraft(panel, 'Hey');
  expect(calls).toEqual(['Hello']);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(2);
});

it.each(['restore', 'import', 'delete-current', 'delete-all'] as const)(
  'invalidates volatile pending work on history %s',
  async (action) => {
    state.ready = true;
    const calls: string[] = [];
    state.queueStream = (text, _delta, signal) =>
      new Promise((_resolve, reject) => {
        calls.push(text);
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    const panel = createPreparedPanel();
    document.body.append(panel);
    enterQueueDraft(panel, 'Hello');
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    enterQueueDraft(panel, 'Hi');
    panel.querySelector<HTMLButtonElement>(`.agent-history-${action}`)!.click();
    if (action.startsWith('delete-')) panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
    await vi.waitFor(() => expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(['Hello']);
  },
);

it('pauses before pagehide review disposal and never auto-sends on BFCache restoration', async () => {
  state.ready = true;
  state.toolContext = 'slide';
  state.editorKind = 'slide';
  state.editorReady = true;
  state.toolPlan.mockResolvedValue({ tool: 'add_slide_text', input: { text: 'Draft' }, readOnly: false });
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Add a new text box on the current slide with this exact plain text: Draft');
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
  enterQueueDraft(panel, 'Hello');
  const hide = new Event('pagehide');
  Object.defineProperty(hide, 'persisted', { value: true });
  window.dispatchEvent(hide);
  const show = new Event('pageshow');
  Object.defineProperty(show, 'persisted', { value: true });
  window.dispatchEvent(show);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(calls).toEqual([]);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
  expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false);
});

it.each(['execute', 'edit'] as const)(
  'keeps queued trusted reads by reference and revokes their provenance on %s',
  async (action) => {
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    state.source = 'Selected original source';
    let finish!: () => void;
    state.queueStream = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const hostRead = await import('../../lib/agent-plugin/ui/host-read-request');
    const prepare = vi.spyOn(hostRead, 'prepareHostRead');
    const panel = createPreparedPanel();
    document.body.append(panel);
    const summary = panel.querySelector<HTMLButtonElement>('[data-task="summarize"]')!;
    try {
      enterQueueDraft(panel, 'Hello');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      summary.click();
      const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
      const text = input.value;
      expect(text).not.toBe('');
      enterQueueDraft(panel, text);
      expect(prepare).not.toHaveBeenCalled();
      if (action === 'edit') {
        panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
        expect(input.value).toBe(text);
        expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
      }
      finish();
      if (action === 'execute') {
        await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
        const { isCurrentHostRead } = await import('../../lib/agent-plugin/ui/task-entry');
        expect(isCurrentHostRead(prepare.mock.calls[0][0])).toBe(true);
        expect(prepare.mock.results[0].value.request.tools).toEqual({});
        expect(state.routing).not.toHaveBeenCalled();
      } else {
        await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
        enterQueueDraft(panel, text);
        await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
        expect(prepare).not.toHaveBeenCalled();
      }
    } finally {
      prepare.mockRestore();
    }
  },
);

it('pauses the next queued request after a real unsupported PDF preflight refusal without starting an answer call', async () => {
  state.ready = true;
  state.editorReady = true;
  state.toolContext = 'pdf';
  state.pdfEffect = 'edit_body';
  state.routing.mockResolvedValue({ task: 'tools', language: 'en' });
  let finish!: () => void;
  state.semanticGate = new Promise((resolve) => {
    finish = resolve;
  });
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Please change the PDF body budget to 200.');
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).not.toBeNull());
  enterQueueDraft(panel, 'Hello');
  finish();
  await vi.waitFor(() => expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false));
  expect(panel.textContent).toContain(t('agentPdfBodyUnsupported'));
  expect(calls).toEqual([]);
  expect(state.apply).not.toHaveBeenCalled();
  expect([...panel.querySelectorAll('.agent-queue-text')].map((row) => row.textContent)).toEqual([
    'Please change the PDF body budget to 200.',
    'Hello',
  ]);
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
  expect(state.conversations!.history().load()).toEqual([]);
});

it('pauses queued work when an explicit direct operation has no verified capability receipt', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'slide';
  state.toolContext = 'slide';
  const { agentTools } = await import('../../lib/agent-plugin/tools');
  let finish!: () => void;
  const execute = vi.spyOn(agentTools.slide_action, 'execute').mockImplementation(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return { verified: false, count: 2, page: 2 } as never;
  });
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  try {
    const panel = createPreparedPanel();
    document.body.append(panel);
    enterQueueDraft(panel, 'Add a slide');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    enterQueueDraft(panel, 'Hello');
    finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    expect(calls).toEqual([]);
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hello');
    expect(panel.textContent).not.toContain(t('agentPlanVerified'));
    expect(panel.textContent).not.toContain(t('agentChangeVerified'));
    expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false);
  } finally {
    execute.mockRestore();
  }
});

it.each(['missing-selection', 'protocol', 'stale', 'stop'] as const)(
  'retains an unresolved request through held routing %s without echoing or persisting an executed turn',
  async (mode) => {
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    if (mode === 'stale') state.source = 'Original selected source';
    state.semanticResponse =
      mode === 'missing-selection'
        ? '{"task":"rewrite","language":"en"}'
        : mode === 'protocol'
          ? '{"unexpected":true}'
          : '{"task":"chat","language":"en"}';
    let finish!: () => void;
    state.semanticGate = new Promise((resolve) => {
      finish = resolve;
    });
    const calls: string[] = [];
    state.queueStream = async (text) => {
      calls.push(text);
    };
    const panel = createPreparedPanel();
    document.body.append(panel);
    const text = 'Please improve the wording of my request.';
    enterQueueDraft(panel, text);
    await vi.waitFor(() => expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentRoutingRequest')));
    expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
    expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
    if (mode === 'stale') state.targetCurrent = false;
    if (mode === 'stop') panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
    finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    expect(calls).toEqual([]);
    expect(state.writing).not.toHaveBeenCalled();
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe(text);
    expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(mode === 'stop');
    expect(state.conversations!.history().load()).toEqual([]);
  },
);

it.each(['unavailable', 'empty'] as const)(
  'retains a trusted %s source request without calling the answer model',
  async (kind) => {
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    const context = await import('../../lib/agent-plugin/ui/request-context');
    const read = vi.spyOn(context, 'captureRequestContext').mockReturnValue({
      editor: { kind: 'word' },
      selection: { text: '', truncated: false },
      content: { scope: 'document-body', ...(kind === 'unavailable' ? { unavailable: true as const } : { text: '' }) },
    });
    const calls: string[] = [];
    state.queueStream = async (text) => {
      calls.push(text);
    };
    try {
      const panel = createPreparedPanel();
      document.body.append(panel);
      panel.querySelector<HTMLButtonElement>('[data-task="read"]')!.click();
      const text = panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value;
      enterQueueDraft(panel, text);
      await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
      expect(calls).toEqual([]);
      expect(state.routing).not.toHaveBeenCalled();
      expect(panel.querySelector('.agent-queue-text')?.textContent).toBe(text);
      expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
      expect(state.conversations!.history().load()).toEqual([]);
    } finally {
      read.mockRestore();
    }
  },
);

it.each([false, true])(
  'allows fresh Send after routing Stop only when older executable work is absent: older=%s',
  async (older) => {
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    state.semanticResponse = '{"task":"chat","language":"en"}';
    let finish!: () => void;
    state.semanticGate = new Promise((resolve) => {
      finish = resolve;
    });
    const calls: string[] = [];
    state.queueStream = async (text) => {
      calls.push(text);
    };
    const panel = createPreparedPanel();
    document.body.append(panel);
    enterQueueDraft(panel, 'Tell me a brief story');
    await vi.waitFor(() => expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentRoutingRequest')));
    if (older) enterQueueDraft(panel, 'Hi');
    panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
    finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    state.semanticResponse = undefined;
    enterQueueDraft(panel, 'Hello');
    if (older) {
      expect(calls).toEqual([]);
      panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
      await vi.waitFor(() => expect(calls).toEqual(['Hi', 'Hello']));
    } else await vi.waitFor(() => expect(calls).toEqual(['Hello']));
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Tell me a brief story');
    expect(panel.querySelector('.agent-queue-recovery')?.textContent).toBe(t('agentStopped'));
    expect(panel.querySelector<HTMLButtonElement>('.agent-queue-send-now')!.hidden).toBe(true);
  },
);

it('keeps a queue-only conversation reachable after switching away during validation without persisting its pending request', async () => {
  state.ready = true;
  state.editorReady = true;
  state.toolContext = 'word';
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finish!: () => void;
  state.semanticGate = new Promise((resolve) => {
    finish = resolve;
  });
  const panel = createPreparedPanel();
  document.body.append(panel);
  const original = activeSession();
  enterQueueDraft(panel, 'Tell me a brief story');
  await vi.waitFor(() => expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentRoutingRequest')));
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  openSession(panel, original);
  expect(state.conversations!.history().load()).toEqual([]);
  expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Tell me a brief story');
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
});

it('retains unsupported native PDF preflight and its next request before any controller turn or tool execution', async () => {
  state.nativeEndpoint = true;
  state.editorReady = true;
  state.toolContext = 'pdf';
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const requests: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push(body);
    await gate;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"effect":"edit_body"}' }, finish_reason: 'stop' }] }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    const panel = createAgentPanel();
    document.body.append(panel);
    const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
    kind.value = 'openai-compatible';
    kind.dispatchEvent(new Event('change'));
    for (const [selector, value] of [
      ['.agent-panel-endpoint-url', 'https://api.example.com/v1'],
      ['.agent-panel-endpoint-model', 'tool-model'],
      ['.agent-panel-endpoint-key', 'sk-test'],
    ]) {
      const field = panel.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('change'));
    }
    const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
    connect.click();
    await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
    enterQueueDraft(panel, 'Change the budget in this PDF to 200.');
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    enterQueueDraft(panel, 'Hello');
    expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
    finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    expect(requests).toHaveLength(1);
    expect(requests[0].tools ?? []).toEqual([]);
    expect(state.apply).not.toHaveBeenCalled();
    expect(state.conversations!.history().load()).toEqual([]);
    expect([...panel.querySelectorAll('.agent-queue-text')].map((row) => row.textContent)).toEqual([
      'Change the budget in this PDF to 200.',
      'Hello',
    ]);
    expect(panel.textContent).toContain(t('agentPdfBodyUnsupported'));
  } finally {
    finish?.();
    vi.unstubAllGlobals();
  }
});

it.each(['stopped', 'failed'] as const)(
  'serializes Apply on the retained original after a %s refinement before a fresh request',
  async (outcome) => {
    state.ready = true;
    state.editorReady = true;
    state.editorKind = 'slide';
    state.toolContext = 'slide';
    let finishCandidate!: () => void;
    state.toolPlan
      .mockResolvedValueOnce({ tool: 'add_slide_text', input: { text: 'Original' }, readOnly: false })
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finishCandidate = () =>
              outcome === 'failed'
                ? reject(new Error('Candidate failed'))
                : resolve({ tool: 'add_slide_text', input: { text: 'Late' }, readOnly: false });
          }),
      );
    const calls: string[] = [];
    state.queueStream = async (text) => {
      calls.push(text);
    };
    const panel = createPreparedPanel();
    document.body.append(panel);
    enterQueueDraft(panel, 'Add a new text box on the current slide with this exact plain text: Original');
    await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
    const original = panel.querySelector<HTMLElement>('.agent-plan-preview')!;
    original.querySelector<HTMLElement>('.agent-plan-refine')!.click();
    enterQueueDraft(panel, 'Change the suggestion text to Candidate');
    await vi.waitFor(() => expect(finishCandidate).toBeTypeOf('function'));
    if (outcome === 'stopped') panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
    finishCandidate();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    expect(original.dataset.state).toBe('pending');
    panel.querySelector<HTMLButtonElement>('.agent-refinement-context button')!.click();
    let finishApply!: () => void;
    state.apply.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishApply = () => resolve('verified');
        }),
    );
    original.querySelector<HTMLElement>('.agent-plan-apply')!.click();
    await vi.waitFor(() => expect(finishApply).toBeTypeOf('function'));
    enterQueueDraft(panel, 'Hello');
    expect(calls).toEqual([]);
    finishApply();
    await vi.waitFor(() => expect(calls).toEqual(['Hello']));
  },
);

it('serializes completed document-result Apply with a fresh Send until the actual write settles', async () => {
  state.ready = true;
  state.editorReady = true;
  state.toolContext = 'word';
  state.semanticResponse = '{"task":"compose","language":"en"}';
  const draft = await import('../../lib/agent-plugin/ui/document-draft');
  const generate = vi.spyOn(draft, 'generateDocumentDraft').mockResolvedValue('Completed article');
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  try {
    const panel = createPreparedPanel();
    document.body.append(panel);
    enterQueueDraft(panel, 'Write an article about autumn');
    await vi.waitFor(() => expect(panel.querySelector('.cui-apply')).not.toBeNull());
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    let finishApply!: () => void;
    state.apply.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishApply = () => resolve('verified');
        }),
    );
    panel.querySelector<HTMLButtonElement>('.cui-apply')!.click();
    await vi.waitFor(() => expect(finishApply).toBeTypeOf('function'));
    state.semanticResponse = undefined;
    enterQueueDraft(panel, 'Hello');
    expect(calls).toEqual([]);
    expect(state.actionDispose).not.toHaveBeenCalled();
    finishApply();
    await vi.waitFor(() => expect(calls).toEqual(['Hello']));
    expect(state.actionDispose).toHaveBeenCalledOnce();
  } finally {
    generate.mockRestore();
  }
});

it.each([
  'fresh',
  'resume',
  'send-now',
  'provider',
  'switch',
  'failed',
  'sent',
  'stop-fresh',
  'delete-current',
  'delete-all',
] as const)(
  'holds a retained native Apply through actual settlement during %s and records only verified owned execution',
  async (mode) => {
    if (mode === 'delete-all')
      state.conversationRepository = {
        load: async () => null,
        save: async (_data, revision) => revision + 1,
        clear: async () => 1,
      };
    state.nativeEndpoint = true;
    state.editorReady = true;
    state.editorKind = 'slide';
    state.toolContext = 'slide';
    const answers: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        const messages = body.messages as Array<{ role: string; content: unknown }>;
        const last = messages.filter((message) => message.role === 'user').at(-1)?.content;
        for (const greeting of ['Hello', 'Hi'])
          if (typeof last === 'string' && (last === greeting || last.endsWith(`User request:\n${greeting}`)))
            answers.push(greeting);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: body.tools?.length
                  ? {
                      content: null,
                      tool_calls: [
                        {
                          id: 'original-native',
                          type: 'function',
                          function: { name: 'add_slide_text', arguments: JSON.stringify({ text: 'Original native' }) },
                        },
                      ],
                    }
                  : { content: 'Connected or answered' },
                finish_reason: body.tools?.length ? 'tool_calls' : 'stop',
              },
            ],
          }),
        );
      }),
    );
    let finishApply: (() => void) | undefined;
    try {
      const panel = createAgentPanel();
      document.body.append(panel);
      const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
      kind.value = 'openai-compatible';
      kind.dispatchEvent(new Event('change'));
      for (const [selector, value] of [
        ['.agent-panel-endpoint-url', 'https://api.example.com/v1'],
        ['.agent-panel-endpoint-model', 'tool-model'],
        ['.agent-panel-endpoint-key', 'sk-test'],
      ]) {
        const field = panel.querySelector<HTMLInputElement>(selector)!;
        field.value = value;
        field.dispatchEvent(new Event('change'));
      }
      const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
      connect.click();
      await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
      enterQueueDraft(panel, 'Put a title on this slide');
      await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
      const original = panel.querySelector<HTMLElement>('.agent-plan-preview')!;
      const originalOwner = activeSession();
      if (mode === 'resume') enterQueueDraft(panel, 'Hello');
      original.querySelector<HTMLElement>('.agent-plan-refine')!.click();
      await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
      panel.querySelector<HTMLButtonElement>('.agent-refinement-context button')!.click();
      let aborts = 0;
      state.apply.mockImplementationOnce(
        (signal?: AbortSignal) =>
          new Promise((resolve, reject) => {
            signal?.addEventListener('abort', () => aborts++);
            finishApply = () =>
              mode === 'failed' ? reject(new Error('Write failed')) : resolve(mode === 'sent' ? 'sent' : 'verified');
          }),
      );
      original.querySelector<HTMLElement>('.agent-plan-apply')!.click();
      await vi.waitFor(() => expect(finishApply).toBeTypeOf('function'));
      if (mode === 'stop-fresh') original.querySelector<HTMLElement>('.agent-plan-cancel')!.click();
      if (mode !== 'resume') enterQueueDraft(panel, 'Hello');
      if (mode === 'resume') panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
      if (mode === 'send-now') {
        panel.querySelector<HTMLButtonElement>('.agent-queue-send-now')!.click();
        panel.querySelector<HTMLButtonElement>('.agent-queue-send-now')!.click();
      }
      if (mode === 'provider') {
        const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
        model.value = 'different-model';
        model.dispatchEvent(new Event('change'));
      }
      if (mode === 'switch') {
        panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
        enterQueueDraft(panel, 'Hi');
      }
      if (mode === 'delete-current' || mode === 'delete-all') {
        panel.querySelector<HTMLButtonElement>(`.agent-history-${mode}`)!.click();
        panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
        await vi.waitFor(() => expect(activeSession()).not.toBe(originalOwner));
        await vi.waitFor(() =>
          expect(panel.querySelector<HTMLElement>('.agent-history-confirmation')!.hidden).toBe(true),
        );
        enterQueueDraft(panel, 'Hi');
        expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hi');
      }
      expect(answers).toEqual([]);
      finishApply!();
      if (mode === 'failed' || mode === 'sent') {
        await vi.waitFor(() => expect(original.dataset.state).not.toBe('applying'));
        expect(answers).toEqual([]);
        panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
      }
      if (mode === 'provider') {
        await vi.waitFor(() => expect(original.dataset.state).not.toBe('applying'));
        expect(answers).toEqual([]);
      } else
        await vi.waitFor(() =>
          expect(answers).toEqual([mode === 'switch' || mode.startsWith('delete-') ? 'Hi' : 'Hello']),
        );
      const history = state.conversations!.history().load();
      const blocks = history.flatMap((message) => (typeof message.content === 'string' ? [] : message.content));
      const receipts = blocks.filter(
        (block) => block.type === 'tool_result' && JSON.parse(block.content).status === 'verified',
      );
      expect(receipts).toHaveLength(mode === 'fresh' || mode === 'resume' ? 1 : 0);
      if (receipts[0]?.type === 'tool_result')
        expect(blocks).toContainEqual({
          type: 'tool_use',
          id: receipts[0].toolUseId,
          name: 'add_slide_text',
          input: { text: 'Original native' },
        });
      if (mode === 'send-now' || mode.startsWith('delete-')) expect(aborts).toBe(1);
      if (mode.startsWith('delete-')) {
        expect(state.conversations!.searchSnapshot().some((item) => item.id === originalOwner)).toBe(false);
        expect(JSON.stringify(history)).not.toContain('Original native');
      }
    } finally {
      finishApply?.();
      vi.unstubAllGlobals();
    }
  },
);

it('shows truthful unavailable actions while a queued request prepares and stops, then restores its exact text', async () => {
  state.ready = true;
  state.editorReady = true;
  state.toolContext = 'word';
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finishRouting!: () => void;
  state.semanticGate = new Promise<void>((resolve) => {
    finishRouting = resolve;
  });
  const panel = createPreparedPanel();
  document.body.append(panel);
  const text = 'Tell me a brief story';
  enterQueueDraft(panel, text);
  await vi.waitFor(() => expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentRoutingRequest')));
  expect(panel.querySelector('.agent-queue-state')?.textContent).toBe(t('agentPreparingTask'));
  for (const button of panel.querySelectorAll<HTMLButtonElement>('.agent-queue-actions button'))
    expect(button.disabled).toBe(true);
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  expect(input.value).toBe('');
  panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
  expect(panel.textContent).not.toContain(t('agentQueueComposerOccupied'));
  panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  expect(panel.querySelector('.agent-queue-state')?.textContent).toBe(t('agentStopping'));
  expect(panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.disabled).toBe(true);
  finishRouting();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  const edit = panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!;
  expect(edit.disabled).toBe(false);
  edit.click();
  expect(input.value).toBe(text);
});

it('distinguishes unavailable recovery from an occupied composer when an edit is refused', async () => {
  state.ready = true;
  let finish!: () => void;
  state.queueStream = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const panel = createPreparedPanel();
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  enterQueueDraft(panel, 'Hi');
  const restore = vi.spyOn(RequestQueue.prototype, 'restore').mockReturnValue(false);
  try {
    panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
    expect(panel.querySelector('.agent-queue-feedback')?.textContent).toBe(t('agentQueueEditUnavailable'));
    expect(panel.textContent).not.toContain(t('agentQueueComposerOccupied'));
  } finally {
    restore.mockRestore();
    finish();
  }
});

it.each(['Hello', 'Tell me a joke'])(
  'continues conversation-only %s while the editor changes during its answer',
  async (text) => {
    state.ready = true;
    state.editorReady = true;
    state.semanticResponse = '{"task":"chat","language":"en"}';
    let finish!: () => void;
    state.queueStream = async () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const send = vi.spyOn(AgentChatController.prototype, 'send');
    const panel = createPreparedPanel();
    document.body.append(panel);
    try {
      enterQueueDraft(panel, text);
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      state.targetCurrent = false;
      finish();
      await expect(send.mock.results.at(-1)!.value).resolves.toMatchObject({ status: 'success' });
      expect(panel.querySelector('.cui-msg-agent')?.textContent).toContain('answer');
      expect(send.mock.calls.at(-1)![1]?.request?.getRequestContext()).toBeUndefined();
      expect(send.mock.calls.at(-1)![1]?.request?.tools).toEqual({});
    } finally {
      send.mockRestore();
    }
  },
);

it('allows classification to finish as ordinary chat after an editor change', async () => {
  state.ready = true;
  state.editorReady = true;
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finish!: () => void;
  state.semanticGate = new Promise((resolve) => {
    finish = resolve;
  });
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Tell me a joke');
  await vi.waitFor(() => expect(panel.querySelector('.cui-root')?.getAttribute('data-activity')).toBe('routing'));
  state.targetCurrent = false;
  finish();
  await vi.waitFor(() => expect(calls).toEqual(['Tell me a joke']));
});

it('keeps queued ordinary chat independent of a later sensitive spreadsheet selection', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'cell';
  state.toolContext = 'cell';
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finish!: () => void;
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
    if (calls.length === 1)
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
  };
  const send = vi.spyOn(AgentChatController.prototype, 'send');
  const panel = createPreparedPanel();
  document.body.append(panel);
  try {
    enterQueueDraft(panel, 'Hello');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    enterQueueDraft(panel, 'Tell me a joke');
    state.source = 'Sensitive later cell value';
    state.targetCurrent = false;
    finish();
    await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Tell me a joke']));
    expect(send.mock.calls.at(-1)![1]?.request?.getRequestContext()).toBeUndefined();
    expect(JSON.stringify(state.conversations!.history().load())).not.toContain('Sensitive later cell value');
  } finally {
    send.mockRestore();
  }
});

it.each(['plain', 'stale-tool', 'read-then-edit'] as const)(
  'preserves native original-scope boundaries during concurrent editing: %s',
  async (mode) => {
    state.nativeEndpoint = true;
    state.editorReady = true;
    state.editorKind = 'slide';
    state.toolContext = 'slide';
    state.readText = 'Original slide source';
    let finish!: () => void;
    let nativeCalls = 0;
    const bodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        nativeCalls++;
        const tools = body.tools?.length;
        if ((mode !== 'read-then-edit' && tools) || (mode === 'read-then-edit' && nativeCalls === 2))
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        const tool = tools && (mode === 'stale-tool' || (mode === 'read-then-edit' && nativeCalls === 1));
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: tool
                  ? {
                      content: null,
                      tool_calls: [
                        {
                          id: 'original-read',
                          type: 'function',
                          function: { name: 'get_presentation_text', arguments: '{}' },
                        },
                      ],
                    }
                  : { content: 'A general conversation answer' },
                finish_reason: tool ? 'tool_calls' : 'stop',
              },
            ],
          }),
        );
      }),
    );
    const send = vi.spyOn(AgentChatController.prototype, 'send');
    try {
      const panel = createAgentPanel();
      document.body.append(panel);
      const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
      kind.value = 'openai-compatible';
      kind.dispatchEvent(new Event('change'));
      for (const [selector, value] of [
        ['.agent-panel-endpoint-url', 'https://api.example.com/v1'],
        ['.agent-panel-endpoint-model', 'tool-model'],
        ['.agent-panel-endpoint-key', 'sk-test'],
      ]) {
        const field = panel.querySelector<HTMLInputElement>(selector)!;
        field.value = value;
        field.dispatchEvent(new Event('change'));
      }
      const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
      connect.click();
      await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
      enterQueueDraft(panel, 'Tell me a joke');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      state.targetCurrent = false;
      state.source = 'Sensitive later selection';
      finish();
      await expect(send.mock.results.at(-1)!.value).resolves.toMatchObject({
        status: mode === 'plain' ? 'success' : 'failed',
      });
      if (mode === 'plain')
        expect(panel.querySelector('.cui-msg-agent')?.textContent).toContain('A general conversation answer');
      else expect(panel.textContent).not.toContain('A general conversation answer');
      expect(state.apply).toHaveBeenCalledTimes(mode === 'read-then-edit' ? 1 : 0);
      expect(JSON.stringify(bodies)).not.toContain('Sensitive later selection');
      expect(nativeCalls).toBe(mode === 'read-then-edit' ? 2 : 1);
      expect(send.mock.calls.at(-1)![1]?.request?.getRequestContext()).toBeUndefined();
    } finally {
      finish?.();
      send.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);

it('serializes only the original selected cell values after routing without recapturing later values', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'cell';
  state.toolContext = 'cell';
  state.source = 'Original cell value';
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finish!: () => void;
  state.semanticGate = new Promise((resolve) => {
    finish = resolve;
  });
  const send = vi.spyOn(AgentChatController.prototype, 'send');
  const panel = createPreparedPanel();
  document.body.append(panel);
  try {
    enterQueueDraft(panel, 'Explain this value');
    await vi.waitFor(() => expect(panel.querySelector('.cui-root')?.getAttribute('data-activity')).toBe('routing'));
    state.source = 'Later private value';
    finish();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    const context = send.mock.calls[0][1]?.request?.getRequestContext();
    expect(context).toContain('Original cell value');
    expect(context).not.toContain('Later private value');
  } finally {
    send.mockRestore();
  }
});

it('omits a selected source for an exact greeting while retaining selection-bound ordinary answers', async () => {
  state.ready = true;
  state.editorReady = true;
  state.source = 'Private selected source';
  const send = vi.spyOn(AgentChatController.prototype, 'send');
  const panel = createPreparedPanel();
  document.body.append(panel);
  try {
    enterQueueDraft(panel, 'Hello');
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    await expect(send.mock.results[0].value).resolves.toMatchObject({ status: 'success' });
    expect(send.mock.calls[0][1]?.request?.getRequestContext()).toBeUndefined();
    state.semanticResponse = '{"task":"chat","language":"en"}';
    let finish!: () => void;
    state.queueStream = async () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    enterQueueDraft(panel, 'Explain this source');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    state.targetCurrent = false;
    finish();
    await expect(send.mock.results.at(-1)!.value).resolves.toMatchObject({ status: 'failed' });
  } finally {
    send.mockRestore();
  }
});

it('allows a queued ordinary chat through a readonly toggle without weakening queued document work', async () => {
  state.ready = true;
  state.editorReady = true;
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finish!: () => void;
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
    if (calls.length === 1)
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  enterQueueDraft(panel, 'Tell me a joke');
  state.readonly = true;
  finish();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Tell me a joke']));
});

it('retains exact pending text when enqueue-time composer capture throws instead of assuming an empty source', async () => {
  state.ready = true;
  state.editorReady = true;
  const context = await import('../../lib/agent-plugin/ui/composer-context');
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  // Only enqueue capture is failed; idle context presentation was already mounted.
  const failure = vi.spyOn(context, 'captureComposerContext').mockImplementationOnce(() => {
    throw new Error('SDK is transitioning');
  });
  try {
    enterQueueDraft(panel, 'Hello');
    await vi.waitFor(() => expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hello'));
    expect(calls).toEqual([]);
    expect(state.conversations!.history().load()).toEqual([]);
    panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
    expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe('Hello');
  } finally {
    failure.mockRestore();
  }
});

it('refuses a document artifact after its original editor scope changes during composition', async () => {
  state.ready = true;
  state.editorReady = true;
  state.toolContext = 'word';
  state.semanticResponse = '{"task":"compose","language":"en"}';
  const draft = await import('../../lib/agent-plugin/ui/document-draft');
  let finish!: () => void;
  const generate = vi.spyOn(draft, 'generateDocumentDraft').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve('Late document artifact');
      }),
  );
  const panel = createPreparedPanel();
  document.body.append(panel);
  try {
    enterQueueDraft(panel, 'Write an article about autumn');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    state.targetCurrent = false;
    finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    expect(panel.textContent).not.toContain('Late document artifact');
    expect(panel.querySelector('.cui-msg-error')).not.toBeNull();
  } finally {
    generate.mockRestore();
  }
});

it.each(['answer', 'apply'] as const)(
  'dictates the next draft during a held %s and queues it once only after explicit Send finishes recognition',
  async (mode) => {
    class Recognition {
      static current: Recognition;
      constructor() {
        Recognition.current = this;
      }
      onstart?: () => void;
      onend?: () => void;
      onresult?: (event: unknown) => void;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
    }
    vi.stubGlobal('SpeechRecognition', Recognition);
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    let finish!: () => void;
    const calls: string[] = [];
    state.queueStream = async (text) => {
      calls.push(text);
      if (mode === 'answer' && calls.length === 1)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
    };
    const draft = await import('../../lib/agent-plugin/ui/document-draft');
    const generate = vi.spyOn(draft, 'generateDocumentDraft').mockResolvedValue('Completed article');
    try {
      const panel = createPreparedPanel();
      document.body.append(panel);
      if (mode === 'answer') enterQueueDraft(panel, 'Hello');
      else {
        state.semanticResponse = '{"task":"compose","language":"en"}';
        enterQueueDraft(panel, 'Write an article about autumn');
        await vi.waitFor(() => expect(panel.querySelector('.cui-apply')).not.toBeNull());
        await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
        state.apply.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve('verified');
            }),
        );
        panel.querySelector<HTMLButtonElement>('.cui-apply')!.click();
        state.semanticResponse = undefined;
      }
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
      expect(Recognition.current).toBeDefined();
      Recognition.current.onstart?.();
      Recognition.current.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'Hi' } }] });
      expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe('Hi');
      expect(calls).toEqual(mode === 'answer' ? ['Hello'] : []);
      panel.querySelector<HTMLButtonElement>('.cui-send')!.click();
      panel.querySelector<HTMLButtonElement>('.cui-send')!.click();
      expect(Recognition.current.stop).toHaveBeenCalledOnce();
      expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
      Recognition.current.onresult?.({ results: [{ isFinal: true, 0: { transcript: 'Hi' } }] });
      Recognition.current.onend?.();
      await vi.waitFor(() => expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hi'));
      expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe('');
      expect(calls).toEqual(mode === 'answer' ? ['Hello'] : []);
      finish();
      await vi.waitFor(() => expect(calls).toEqual(mode === 'answer' ? ['Hello', 'Hi'] : ['Hi']));
    } finally {
      finish?.();
      generate.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);

it.each(['switch', 'close', 'disable', 'delete', 'pagehide'] as const)(
  'closes next-draft dictation during a held answer on %s and ignores obsolete recognition callbacks',
  async (mode) => {
    class Recognition {
      static current: Recognition;
      constructor() {
        Recognition.current = this;
      }
      onstart?: () => void;
      onend?: () => void;
      onresult?: (event: unknown) => void;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
    }
    vi.stubGlobal('SpeechRecognition', Recognition);
    state.ready = true;
    state.editorReady = true;
    let finish!: () => void;
    const calls: string[] = [];
    state.queueStream = async (text) => {
      calls.push(text);
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    try {
      const panel = createPreparedPanel();
      document.body.append(panel);
      enterQueueDraft(panel, 'Hello');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
      expect(Recognition.current).toBeDefined();
      Recognition.current.onstart?.();
      const late = Recognition.current.onresult!;
      late({ results: [{ isFinal: false, 0: { transcript: 'Next draft' } }] });
      if (mode === 'switch') panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
      else if (mode === 'close') setAgentPanelOpen(false);
      else if (mode === 'disable') await (await import('../../lib/agent-plugin/ui/panel')).setAgentPanelEnabled(false);
      else if (mode === 'delete') {
        panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
        panel.querySelector<HTMLButtonElement>('.agent-history-delete-current')!.click();
        panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
      } else window.dispatchEvent(new Event('pagehide'));
      expect(Recognition.current.abort).toHaveBeenCalledOnce();
      const draft = panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value;
      late({ results: [{ isFinal: true, 0: { transcript: 'Obsolete next request' } }] });
      Recognition.current.onend?.();
      expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe(draft);
      expect(calls).toEqual(['Hello']);
      expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
    } finally {
      finish?.();
      vi.unstubAllGlobals();
    }
  },
);

it('keeps a known blocked writing request in the composer and opens settings instead of enqueueing failures', async () => {
  state.ready = true;
  state.editorReady = true;
  state.source = 'Original selected text';
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-load')?.textContent).toBe(t('agentModelInUse')));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Polish the selected text';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const send = panel.querySelector<HTMLButtonElement>('.cui-send')!;
  expect(send.textContent).toBe(t('agentSettings'));
  send.click();
  expect(input.value).toBe('Polish the selected text');
  expect(panel.dataset.view).toBe('settings');
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
  expect(panel.querySelectorAll('.cui-msg-error')).toHaveLength(0);
  expect(state.writing).not.toHaveBeenCalled();
});

it('keeps artifact refinement independent of unavailable Office context and retries setup explicitly', async () => {
  const { createArtifactStore } = await import('../../lib/agent-plugin/artifacts/store');
  const artifact = await createArtifactStore().create({
    title: 'Standalone draft',
    text: 'Only artifact content',
    provenance: {},
  });
  state.editorReady = false;
  const panel = createAgentPanel();
  panel.querySelector<HTMLButtonElement>('.agent-workspace-toggle')!.click();
  await vi.waitFor(() => expect(panel.querySelector(`[data-artifact="${artifact.id}"]`)).not.toBeNull());
  panel.querySelector<HTMLButtonElement>(`[data-artifact="${artifact.id}"]`)!.click();
  await vi.waitFor(() => expect(panel.querySelector('.agent-artifact-editor textarea')).not.toBeNull());
  panel.querySelector<HTMLButtonElement>('[data-action=refine]')!.click();
  const instruction = panel.querySelector<HTMLInputElement>('.agent-artifact-workflow input')!;
  instruction.value = 'Shorten';
  const send = () =>
    panel
      .querySelector<HTMLFormElement>('.agent-artifact-workflow form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
  send();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-artifact-workflow [role=status]')?.textContent).toBe(
      t('agentArtifactRevisionPrepare'),
    ),
  );
  expect(state.preload).not.toHaveBeenCalled();
  state.preload.mockImplementation(async () => {
    state.ready = true;
  });
  panel.querySelector<HTMLElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(state.ready).toBe(true));
  await vi.waitFor(() => expect(panel.querySelector('.agent-model-status')?.textContent).not.toBe(t('agentPreparing')));
  const calls: string[] = [];
  state.queueStream = async (text) => {
    calls.push(text);
  };
  send();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-artifact-workflow [role=status]')?.textContent).toBe(
      t('agentArtifactRevisionReady'),
    ),
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('Only artifact content');
  expect(state.routing).not.toHaveBeenCalled();
  expect(state.generate).not.toHaveBeenCalled();
  expect(state.toolPlan).not.toHaveBeenCalled();
  expect(state.apply).not.toHaveBeenCalled();
  expect(panel.querySelector<HTMLTextAreaElement>('.agent-artifact-editor textarea')!.value).toBe(
    'Only artifact content',
  );
});

it.each(['error', 'expired', 'abort'] as const)(
  'disposes a completed result action after %s settlement',
  async (mode) => {
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    state.semanticResponse = '{"task":"compose","language":"en"}';
    const draft = await import('../../lib/agent-plugin/ui/document-draft');
    const generate = vi.spyOn(draft, 'generateDocumentDraft').mockResolvedValue('Completed article');
    try {
      const panel = createPreparedPanel();
      document.body.append(panel);
      enterQueueDraft(panel, 'Write an article about autumn');
      await vi.waitFor(() => expect(panel.querySelector('.cui-apply')).not.toBeNull());
      await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
      let completed = false;
      state.apply.mockImplementationOnce(async (signal: AbortSignal) => {
        if (mode === 'error') throw new Error('native failure');
        if (mode === 'abort') window.dispatchEvent(new Event('pagehide'));
        else panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
        if (mode === 'abort') expect(signal.aborted).toBe(true);
        completed = true;
        return 'verified';
      });
      panel.querySelector<HTMLButtonElement>('.cui-apply')!.click();
      await vi.waitFor(() => expect(state.actionDispose).toHaveBeenCalledOnce());
      expect(completed).toBe(mode !== 'error');
    } finally {
      generate.mockRestore();
    }
  },
);

it.each(['length', 'max_tokens', 'content_filter'])(
  'retains incomplete native document prose and pauses the queue on %s',
  async (reason) => {
    state.nativeEndpoint = true;
    state.editorReady = true;
    state.editorKind = 'slide';
    state.toolContext = 'slide';
    let finish!: () => void;
    let nativeCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        if (body.tools?.length) {
          nativeCalls++;
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: body.tools?.length ? 'Partial document explanation' : 'connected' },
                finish_reason: body.tools?.length ? reason : 'stop',
              },
            ],
          }),
        );
      }),
    );
    try {
      const panel = createAgentPanel();
      document.body.append(panel);
      const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
      kind.value = 'openai-compatible';
      kind.dispatchEvent(new Event('change'));
      for (const [selector, value] of [
        ['.agent-panel-endpoint-url', 'https://api.example.com/v1'],
        ['.agent-panel-endpoint-model', 'tool-model'],
        ['.agent-panel-endpoint-key', 'sk-test'],
      ]) {
        const field = panel.querySelector<HTMLInputElement>(selector)!;
        field.value = value;
        field.dispatchEvent(new Event('change'));
      }
      const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
      connect.click();
      await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
      const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
      task.value = 'tools';
      task.dispatchEvent(new Event('change'));
      enterQueueDraft(panel, 'Read this slide and explain its content');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      enterQueueDraft(panel, 'Hello');
      finish();
      await vi.waitFor(() => expect(panel.textContent).toContain(t('agentResponseIncomplete')));
      expect(panel.querySelector('[data-interrupted]')?.textContent).toContain('Partial document explanation');
      expect(panel.querySelector('.agent-queue-resume')).not.toBeNull();
      expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hello');
      expect(nativeCalls).toBe(1);
      expect(state.apply).not.toHaveBeenCalled();
    } finally {
      finish?.();
      vi.unstubAllGlobals();
    }
  },
);

it('retains incomplete schema document-task prose without finalizing its live answer', async () => {
  state.ready = true;
  state.actualDocumentTask = true;
  state.semanticResponse = '{"task":"tools","language":"en"}';
  state.structuredStream = async (_messages, _schema, delta) => {
    const text = '{"kind":"answer","text":"Partial schema explanation';
    delta(text);
    return { text, assistant: { role: 'assistant', content: text }, toolCalls: [], stopReason: 'max_tokens' };
  };
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Explain what should happen next in this presentation.');
  await vi.waitFor(() => expect(panel.textContent).toContain(t('agentResponseIncomplete')));
  expect(panel.querySelector('[data-interrupted]')?.textContent).toContain('Partial schema explanation');
  expect(state.apply).not.toHaveBeenCalled();
});
