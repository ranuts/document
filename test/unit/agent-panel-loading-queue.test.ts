import {
  state,
  createPreparedPanel,
  activeSession,
  openSession,
  enterQueueDraft,
  delayedConversationRepository,
  createAgentPanel,
  t,
  AgentChatController,
  ChatView,
} from './helpers/agent-panel-loading-harness';
import { expect, it, vi } from 'vitest';

it('ends planning feedback on visible direct task text without requiring a tool result', async () => {
  state.ready = true;
  state.semanticResponse = '{"task":"tools","language":"en"}';
  let emit!: (text: string) => void;
  let finish!: (text: string) => void;
  state.directTaskAnswer = (delta) => {
    emit = delta!;
    return new Promise<string>((resolve) => (finish = resolve));
  };
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Explain what should happen next in this presentation.';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  try {
    await vi.waitFor(() => expect(emit).toBeDefined());
    emit('<think>Internal reasoning');
    expect(panel.querySelector('.cui-root')?.getAttribute('data-activity')).toBe('planning');
    expect(panel.querySelector('.cui-msg-agent')).toBeNull();
    expect(panel.querySelector<HTMLElement>('.cui-progress')?.hidden).toBe(false);
    emit('</think>Direct useful answer');
    await vi.waitFor(() =>
      expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('Direct useful answer'),
    );
    expect(panel.querySelector('.cui-root')?.getAttribute('data-activity')).toBe('responding');
    expect(panel.querySelector<HTMLElement>('.cui-progress')?.hidden).toBe(true);
    expect(panel.querySelector('.cui-elapsed')?.textContent).toBe('');
    expect(state.toolPlan).not.toHaveBeenCalled();
    expect(state.apply).not.toHaveBeenCalled();
  } finally {
    finish?.('Direct useful answer');
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  }
});

it('streams a grounded answer before completion and stores one complete reply', async () => {
  state.ready = true;
  state.readText = 'Budget is 120';
  state.toolPlan.mockResolvedValue({ tool: 'get_presentation_text', input: {}, readOnly: true });
  let finish!: (text: string) => void;
  state.readAnswer.mockImplementation((_provider, _request, _context, _exchange, _signal, delta) => {
    delta?.('Budget: ');
    return new Promise<string>((resolve) => {
      finish = resolve;
    });
  });
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read this presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  try {
    await vi.waitFor(() => expect(panel.querySelector('.cui-streaming .cui-bubble')?.textContent).toBe('Budget: '));
    expect(panel.querySelector('.cui-send-stop')).not.toBeNull();
    expect(panel.querySelector('.cui-status')?.textContent).toBe('');
    input.value = 'Next request';
    input.dispatchEvent(new Event('input'));
  } finally {
    // Transport normally emits every token before resolving its final response.
    const delta = state.readAnswer.mock.calls[0]?.[5] as ((text: string) => void) | undefined;
    delta?.('120');
    finish?.('Budget: 120');
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  }
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  expect(panel.querySelectorAll('.cui-msg-agent')).toHaveLength(1);
  expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('Budget: 120');
  expect(input.value).toBe('Next request');
});

it.each(['complete', 'cancel'] as const)(
  'preserves exact structured draft content on %s and protects unfinished bodies',
  async (mode) => {
    state.ready = true;
    state.editorReady = true;
    state.editorKind = 'word';
    state.toolContext = 'word';
    state.semanticResponse = '{"task":"compose","language":"en"}';
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const body = '[first] and **second**';
    state.structuredStream = async (_messages, _schema, delta) => {
      delta('{"text":"[first]');
      await gate;
      delta(' and **second**"}');
      return {
        text: JSON.stringify({ text: body }),
        toolCalls: [],
        stopReason: 'stop',
        assistant: { role: 'assistant', content: body },
      };
    };
    const panel = createPreparedPanel();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Write a short document';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    try {
      await vi.waitFor(() => expect(panel.querySelector('.cui-streaming .cui-bubble')?.textContent).toBe('[first]'));
      const write = panel.querySelector<HTMLButtonElement>('.cui-apply')!;
      write.click();
      expect(state.apply).not.toHaveBeenCalled();
      if (mode === 'cancel') panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
    } finally {
      finish();
      await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    }
    expect(panel.querySelectorAll('.cui-msg-agent')).toHaveLength(1);
    expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
    if (mode === 'complete') {
      expect(panel.querySelector('.cui-msg-agent')?.getAttribute('data-source')).toBe(body);
      expect(panel.querySelector('.cui-msg-agent')?.hasAttribute('data-interrupted')).toBe(false);
    } else {
      expect(panel.querySelector('.cui-msg-agent')?.getAttribute('data-source')).toBe('[first]');
      expect(panel.querySelector('.cui-msg-agent')?.getAttribute('data-interrupted')).toBe('true');
      expect(panel.querySelector('.cui-apply')).toBeNull();
    }
    expect(state.apply).not.toHaveBeenCalled();
  },
);

it.each(['', 'Hello there'])(
  'preserves a blocked rewrite and opens its settings with composer draft %j',
  async (draft) => {
    state.ready = true;
    state.editorReady = true;
    state.source = 'Original selected text';
    state.semanticResponse = '{"task":"rewrite","language":"en"}';
    const panel = createPreparedPanel();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Improve this selection';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    expect(panel.querySelector('.cui-msg-error')).toBeNull();
    expect(input.value).toBe('');
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Improve this selection');
    input.value = draft;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
    expect(input.value).toBe(draft);
    expect(panel.getAttribute('data-view')).toBe('settings');
    expect(panel.querySelectorAll('.cui-msg-error')).toHaveLength(0);
    expect(state.conversations!.history().load()).toEqual([]);
    expect(state.writing).not.toHaveBeenCalled();
    const setup = panel.querySelector<HTMLButtonElement>('.agent-prepare-action')!;
    expect(setup.hidden).toBe(Boolean(draft));
    if (!draft) setup.click();
    expect(panel.getAttribute('data-view')).toBe('settings');
  },
);

it('keeps the draft unsent if the editor selection changes while dictation is finishing', async () => {
  const recognition: { current?: { onresult?: (event: unknown) => void; onend?: () => void } } = {};
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      constructor() {
        recognition.current = this;
      }
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start() {}
      stop() {}
      abort() {}
    },
  );
  try {
    state.ready = true;
    state.editorReady = true;
    state.source = 'Original selected text';
    const panel = createPreparedPanel();
    panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
    recognition.current!.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'Improve the selection' } }] });
    panel.querySelector<HTMLButtonElement>('.cui-send')!.click();
    state.targetCurrent = false;
    recognition.current!.onend?.();
    await vi.waitFor(() => expect(panel.textContent).toContain(t('agentSendContextChanged')));
    expect(state.routing).not.toHaveBeenCalled();
    expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe('Improve the selection');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps dictation unsent when no editor target can be bound at the Send gesture', async () => {
  const recognition: { current?: { onresult?: (event: unknown) => void; onend?: () => void } } = {};
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      constructor() {
        recognition.current = this;
      }
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start() {}
      stop() {}
      abort() {}
    },
  );
  const targetModule = await import('../../lib/agent-plugin/document-tool-action');
  const capture = vi.spyOn(targetModule, 'captureDocumentToolScope');
  try {
    state.ready = true;
    state.editorReady = true;
    const panel = createPreparedPanel();
    capture.mockImplementation(() => {
      throw new Error('Editor is still loading');
    });
    panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
    recognition.current!.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'Improve the selection' } }] });
    panel.querySelector<HTMLButtonElement>('.cui-send')!.click();
    capture.mockRestore();
    recognition.current!.onend?.();
    await vi.waitFor(() => expect(panel.textContent).toContain(t('agentEditorLoading')));
    expect(state.routing).not.toHaveBeenCalled();
    expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe('Improve the selection');
  } finally {
    capture.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('answers an exact greeting without displaying a classification phase or copying document-body context', async () => {
  state.ready = true;
  state.editorReady = true;
  state.semanticResponse = '{"task":"chat","language":"en"}';
  const activity = vi.spyOn(ChatView.prototype, 'setActivity');
  const send = vi.spyOn(AgentChatController.prototype, 'send');
  const panel = createPreparedPanel();
  try {
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Hello';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
    expect(activity).not.toHaveBeenCalledWith('routing');
    expect(send).toHaveBeenCalledOnce();
    const request = send.mock.calls[0][1]!.request!;
    expect(request.getRequestContext()).toBeUndefined();
  } finally {
    activity.mockRestore();
    send.mockRestore();
  }
});

it.each(['Hello', 'Tell me a brief story'])('records only observed request timing stages for %s', async (question) => {
  state.ready = true;
  state.editorReady = true;
  state.semanticResponse = '{"task":"chat","language":"en"}';
  state.usage = { contextPreparationDurationMs: 2, timeToFirstTextMs: 3, responseDurationMs: 5 };
  const measure = vi.fn();
  const now = performance.now.bind(performance);
  vi.stubGlobal('performance', { now, measure, clearMeasures: vi.fn() });
  try {
    const panel = createPreparedPanel();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = question;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(measure).toHaveBeenCalledOnce());
    const [name, options] = measure.mock.calls[0];
    expect(name).toMatch(/^document\.assistant\.request\.[0-7]$/);
    expect(options.detail).toMatchObject({
      status: 'success',
      firstProviderTextMs: expect.any(Number),
      firstFilteredTextMs: expect.any(Number),
      providerContextPreparationDurationMs: 2,
      providerTimeToFirstTextMs: 3,
      providerResponseDurationMs: 5,
    });
    expect(Object.hasOwn(options.detail, 'routingDurationMs')).toBe(question !== 'Hello');
    // Detached jsdom panel cannot claim actual presentation from buffered text.
    expect(options.detail).not.toHaveProperty('firstPresentedTextMs');
    expect(Object.values(options.detail).every((value) => value === 'success' || typeof value === 'number')).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['switch', 'restore', 'import', 'delete', 'delete-all', 'provider', 'disable', 'pagehide'] as const)(
  'records supersession before %s cancels the current queued execution',
  async (action) => {
    state.ready = true;
    state.editorReady = true;
    let finish!: () => void;
    state.queueStream = async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    const measure = vi.fn();
    const now = performance.now.bind(performance);
    vi.stubGlobal('performance', { now, measure, clearMeasures: vi.fn() });
    try {
      const panel = createPreparedPanel();
      enterQueueDraft(panel, 'Hello');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      if (action === 'switch') panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
      else if (action === 'restore') {
        vi.spyOn(state.conversations!, 'restoreSaved').mockResolvedValue();
        panel.querySelector<HTMLButtonElement>('.agent-history-restore')!.click();
      } else if (action === 'import') {
        vi.spyOn(state.conversations!, 'importLegacy').mockResolvedValue();
        panel.querySelector<HTMLButtonElement>('.agent-history-import')!.click();
      } else if (action === 'delete' || action === 'delete-all') {
        panel
          .querySelector<HTMLButtonElement>(
            action === 'delete' ? '.agent-history-delete-current' : '.agent-history-delete-all',
          )!
          .click();
        panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
      } else if (action === 'provider') {
        const provider = panel.querySelector<HTMLSelectElement>('.agent-panel-provider')!;
        provider.value = 'wllama';
        provider.dispatchEvent(new Event('change'));
      } else if (action === 'disable')
        await (await import('../../lib/agent-plugin/ui/panel')).setAgentPanelEnabled(false);
      else window.dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() => expect(measure).toHaveBeenCalledOnce());
      expect(measure.mock.calls[0][1].detail.status).toBe('superseded');
      finish();
      await Promise.resolve();
      expect(measure).toHaveBeenCalledOnce();
    } finally {
      finish?.();
      vi.unstubAllGlobals();
    }
  },
);

it.each(['stop', 'send-now', 'stop-switch'] as const)(
  'preserves the first stopped timing outcome for %s',
  async (action) => {
    state.ready = true;
    state.editorReady = true;
    let finish!: () => void;
    let calls = 0;
    state.queueStream = async () => {
      if (++calls === 1)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
    };
    const measure = vi.fn();
    const now = performance.now.bind(performance);
    vi.stubGlobal('performance', { now, measure, clearMeasures: vi.fn() });
    try {
      const panel = createPreparedPanel();
      enterQueueDraft(panel, 'Hello');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      if (action === 'send-now') {
        enterQueueDraft(panel, 'Hi');
        panel.querySelector<HTMLButtonElement>('.agent-queue-send-now')!.click();
      } else panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
      if (action === 'stop-switch') panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
      expect(measure).toHaveBeenCalledOnce();
      expect(measure.mock.calls[0][1].detail.status).toBe('stopped');
      finish();
      if (action === 'send-now') {
        await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(2));
        expect(measure.mock.calls[1][1].detail.status).toBe('success');
      } else await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
      expect(measure.mock.calls[0][1].detail.status).toBe('stopped');
    } finally {
      finish?.();
      vi.unstubAllGlobals();
    }
  },
);

it('keeps the current timing owner when a different conversation is deleted', async () => {
  state.ready = true;
  state.editorReady = true;
  let finish!: () => void;
  state.queueStream = async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
  };
  const measure = vi.fn();
  const now = performance.now.bind(performance);
  vi.stubGlobal('performance', { now, measure, clearMeasures: vi.fn() });
  try {
    const panel = createPreparedPanel();
    const store = state.conversations!;
    const current = store.activeId;
    const other = store.create().id;
    store.history().save([{ role: 'user', content: 'Other conversation' }]);
    store.select(current);
    enterQueueDraft(panel, 'Hello');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
    panel.querySelector<HTMLButtonElement>(`.agent-conversation-delete[data-id="${other}"]`)!.click();
    panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
    await vi.waitFor(() => expect(store.list().some((item) => item.id === other)).toBe(false));
    expect(measure).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(measure).toHaveBeenCalledOnce());
    expect(measure.mock.calls[0][1].detail.status).toBe('success');
  } finally {
    finish?.();
    vi.unstubAllGlobals();
  }
});

it('stages a selected summary as a trusted read and answers only on explicit Send without writing consent', async () => {
  state.ready = true;
  state.editorReady = true;
  state.toolContext = 'word';
  state.source = 'Selected source';
  state.semanticResponse = '{"task":"tools","language":"en"}';
  const panel = createPreparedPanel();
  const send = vi.spyOn(AgentChatController.prototype, 'send');
  try {
    panel.querySelector<HTMLButtonElement>('[data-task="summarize"]')!.click();
    expect(send).not.toHaveBeenCalled();
    expect(state.writing).not.toHaveBeenCalled();
    panel.querySelector<HTMLButtonElement>('.cui-send')!.click();
    await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1]?.request?.tools).toEqual({});
    expect(state.writing).not.toHaveBeenCalled();
    expect(state.routing).not.toHaveBeenCalled();
    expect(state.toolPlan).not.toHaveBeenCalled();
    expect(state.apply).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
  }
});

it('keeps semantic routing for an exact greeting while an unexecuted suggestion is pending', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'slide';
  state.routing.mockResolvedValue({ task: 'tools', language: 'en' });
  state.toolPlan.mockResolvedValue({ tool: 'add_slide_text', input: { text: 'Draft' }, readOnly: false });
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Add a new text box on the current slide with this exact plain text: Draft';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  state.semanticResponse = '{"task":"chat","language":"en"}';
  const activity = vi.spyOn(ChatView.prototype, 'setActivity');
  try {
    input.value = 'Hello';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(activity).not.toHaveBeenCalledWith('routing');
    expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
    panel.querySelector<HTMLButtonElement>('.agent-queue-send-now')!.click();
    await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
    expect(activity).toHaveBeenCalledWith('routing');
    expect(state.apply).not.toHaveBeenCalled();
  } finally {
    activity.mockRestore();
  }
});

it.each(['English selection '.repeat(600), '中文选区。'.repeat(2000), '"\\\n'.repeat(3000)])(
  'answers ordinary chat with a large selection using a bounded context envelope',
  async (source) => {
    state.ready = true;
    state.editorReady = true;
    state.source = source;
    state.semanticResponse = '{"task":"chat","language":"en"}';
    const panel = createPreparedPanel();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Tell me a brief story';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
    expect(panel.querySelector('.cui-msg-error')).toBeNull();
  },
);

it('opens the latest meaningful chat from the assistant title without loading opted-out history', () => {
  const panel = createAgentPanel();
  const store = state.conversations!;
  const first = store.activeId;
  vi.spyOn(Date, 'now').mockReturnValueOnce(10);
  store.history().save([{ role: 'user', content: 'Older chat' }]);
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const latest = store.activeId;
  vi.spyOn(Date, 'now').mockReturnValueOnce(20);
  store.history().save([{ role: 'user', content: 'Latest chat' }]);
  openSession(panel, first);
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const restore = vi.spyOn(store, 'restoreSaved');
  const history = vi.spyOn(store, 'history');
  const title = panel.querySelector<HTMLButtonElement>('button.agent-panel-title');
  expect(title).not.toBeNull();
  expect(title!.type).toBe('button');
  expect(title!.textContent).toBe(t('agentTitle'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.click();
  title!.click();
  expect(panel.dataset.view).toBe('chat');
  expect(store.activeId).toBe(latest);
  expect(panel.querySelector('.cui-msg-user')?.textContent).toBe('Latest chat');
  expect(restore).not.toHaveBeenCalled();
  expect(history).toHaveBeenCalledOnce();
});

it('keeps drafts with their displayed owners across new-chat and title navigation', () => {
  const panel = createAgentPanel();
  const store = state.conversations!;
  const original = store.activeId;
  store.history().save([{ role: 'user', content: 'Existing chat' }]);
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Original draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const blank = store.activeId;
  expect(input.value).toBe('');
  input.value = 'Blank chat draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(store.activeId).toBe(original);
  expect(input.value).toBe('Original draft');
  openSession(panel, blank);
  expect(input.value).toBe('Blank chat draft');
  expect(store.history().load()).toEqual([]);
  openSession(panel, original);
  expect(input.value).toBe('Original draft');
});

it.each(['starting', 'listening', 'finishing'] as const)(
  'keeps %s dictation with its owner when the title returns to another chat',
  (phase) => {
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
    try {
      const panel = createAgentPanel();
      const store = state.conversations!;
      const original = store.activeId;
      store.history().save([{ role: 'user', content: 'Existing chat' }]);
      const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
      input.value = 'Original target draft';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
      const owner = store.activeId;
      input.value = 'New chat draft';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
      const recognition = Recognition.current;
      if (phase !== 'starting') {
        recognition.onstart?.();
        recognition.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'Dictated continuation' } }] });
      }
      if (phase === 'finishing') panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
      expect(panel.querySelector<HTMLElement>('.agent-speech')!.dataset.state).toBe(phase);
      const dictated = input.value;
      panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
      expect(store.activeId).toBe(original);
      expect(recognition.abort).toHaveBeenCalledOnce();
      expect(input.value).toBe('Original target draft');
      recognition.onstart?.();
      recognition.onresult?.({ results: [{ isFinal: true, 0: { transcript: 'Obsolete speech' } }] });
      recognition.onend?.();
      expect(input.value).toBe('Original target draft');
      openSession(panel, owner);
      expect(input.value).toBe(dictated);
      openSession(panel, original);
      expect(input.value).toBe('Original target draft');
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it('keeps the existing draft or empty chat when the title has no meaningful history', () => {
  const panel = createAgentPanel();
  const original = activeSession();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Unsent draft';
  panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.click();
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(panel.dataset.view).toBe('chat');
  expect(activeSession()).toBe(original);
  expect(input.value).toBe('Unsent draft');
  input.value = '';
  panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(panel.dataset.view).toBe('chat');
  expect(activeSession()).toBe(original);
  expect(state.conversations!.list()).toHaveLength(1);
});

it('does not interrupt the displayed new chat while its first request is still validating', async () => {
  state.ready = true;
  const panel = createPreparedPanel();
  state.conversations!.history().save([{ role: 'user', content: 'Older chat' }]);
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const original = activeSession();
  let finish!: () => void;
  state.semanticResponse = '{"task":"chat","language":"en"}';
  state.semanticGate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  enterQueueDraft(panel, 'Tell me a brief story');
  await vi.waitFor(() => expect(panel.querySelector('.agent-queue-entry')).not.toBeNull());
  expect(state.conversations!.history().load()).toEqual([]);
  panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.click();
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(panel.dataset.view).toBe('chat');
  expect(activeSession()).toBe(original);
  finish();
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
});

it('returns to a paused chat from the title without resuming its queued requests', async () => {
  state.ready = true;
  const calls: string[] = [];
  state.queueStream = (text, _delta, signal) =>
    new Promise((_resolve, reject) => {
      calls.push(text);
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const panel = createPreparedPanel();
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  const original = activeSession();
  enterQueueDraft(panel, 'Hi');
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(calls).toEqual(['Hello']);
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(activeSession()).toBe(original);
  expect(calls).toEqual(['Hello']);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
  expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false);
});

it('keeps the displayed live answer even when another conversation receives a newer update', async () => {
  state.ready = true;
  let finish!: () => void;
  let aborted = false;
  state.queueStream = (_text, _delta, signal) =>
    new Promise((resolve) => {
      finish = resolve;
      signal?.addEventListener(
        'abort',
        () => {
          aborted = true;
        },
        { once: true },
      );
    });
  const panel = createPreparedPanel();
  const store = state.conversations!;
  const previous = store.activeId;
  store.history().save([{ role: 'user', content: 'Previous chat' }]);
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const current = store.activeId;
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(finish).toBeDefined());
  vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() + 1000);
  store.history(previous).save([{ role: 'user', content: 'Later background result' }]);
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(store.activeId).toBe(current);
  expect(aborted).toBe(false);
  finish();
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
});

it('returns to a draft-only chat when the title has no saved messages', () => {
  const panel = createAgentPanel();
  const original = activeSession();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Draft-only chat';
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(activeSession()).toBe(original);
  expect(input.value).toBe('Draft-only chat');
});

it('clears noncurrent draft-only history membership on restore without keeping its old draft', async () => {
  const panel = createAgentPanel();
  const store = state.conversations!;
  const blank = store.activeId;
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Discarded by restore';
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  store.history().save([{ role: 'user', content: 'Current chat' }]);
  vi.spyOn(store, 'restoreSaved').mockResolvedValue();
  panel.querySelector<HTMLButtonElement>('.agent-history-restore')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-user')?.textContent).toBe('Current chat'));
  panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
  expect(panel.querySelector(`.agent-conversation-open[data-id="${blank}"]`)).toBeNull();
  expect(input.value).toBe('');
});

it('preserves the current draft when deleting a different draft-only conversation', async () => {
  const panel = createAgentPanel();
  const store = state.conversations!;
  const other = store.activeId;
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Deleted draft';
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const current = store.activeId;
  input.value = 'Current draft';
  panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
  panel.querySelector<HTMLButtonElement>(`.agent-conversation-delete[data-id="${other}"]`)!.click();
  panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
  await vi.waitFor(() => expect(store.list().some((item) => item.id === other)).toBe(false));
  expect(store.activeId).toBe(current);
  expect(input.value).toBe('Current draft');
  panel.querySelector<HTMLButtonElement>('.agent-panel-title')!.click();
  expect(store.activeId).toBe(current);
  expect(input.value).toBe('Current draft');
});

it('preserves deletion continuity for a held current reply and its next draft', async () => {
  state.ready = true;
  let finish!: () => void;
  let aborted = false;
  let calls = 0;
  state.queueStream = async (_text, delta, signal) => {
    if (++calls > 1) return;
    delta('Partial ');
    signal?.addEventListener(
      'abort',
      () => {
        aborted = true;
      },
      { once: true },
    );
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
  };
  const panel = createPreparedPanel();
  const store = state.conversations!;
  const other = store.activeId;
  store.history().save([{ role: 'user', content: 'Other chat' }]);
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const current = store.activeId;
  enterQueueDraft(panel, 'Hello');
  const dispose = vi.spyOn(AgentChatController.prototype, 'dispose');
  try {
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const live = panel.querySelector('.cui-streaming');
    enterQueueDraft(panel, 'Hi');
    const queuedId = panel.querySelector<HTMLElement>('.agent-queue-edit')!.dataset.entry;
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Keep next draft';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    dispose.mockClear();
    panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
    panel.querySelector<HTMLButtonElement>(`.agent-conversation-delete[data-id="${other}"]`)!.click();
    panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
    await vi.waitFor(() => expect(panel.querySelector<HTMLElement>('.agent-history-confirmation')!.hidden).toBe(true));
    expect(store.activeId).toBe(current);
    expect(aborted).toBe(false);
    expect(dispose).not.toHaveBeenCalled();
    expect(panel.querySelector('.cui-streaming')).toBe(live);
    expect(panel.querySelector<HTMLElement>('.agent-queue-edit')?.dataset.entry).toBe(queuedId);
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Hi');
    expect(calls).toBe(1);
    expect(panel.querySelector('.cui-send-stop')).not.toBeNull();
    expect(input.value).toBe('Keep next draft');
    finish();
    await vi.waitFor(() =>
      expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('Partial answer'),
    );
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(input.value).toBe('Keep next draft');
  } finally {
    dispose.mockRestore();
    finish?.();
  }
});

it('preserves deletion continuity for loaded pages, action nodes, draft and reading offset', async () => {
  const panel = createAgentPanel();
  const store = state.conversations!;
  const current = store.activeId;
  store.history().save(
    Array.from({ length: 100 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      content: `Message ${index}`,
    })),
  );
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const other = store.activeId;
  store.history().save([{ role: 'user', content: 'Other chat' }]);
  openSession(panel, current);
  panel.querySelector<HTMLButtonElement>('.cui-load-earlier')!.click();
  const messages = panel.querySelector<HTMLElement>('.cui-messages')!;
  expect(messages.querySelectorAll('.cui-msg')).toHaveLength(80);
  const first = messages.querySelector('.cui-msg');
  const copy = messages.querySelector('.cui-copy');
  messages.scrollTop = 150;
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Keep reading draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
  panel.querySelector<HTMLButtonElement>(`.agent-conversation-delete[data-id="${other}"]`)!.click();
  panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
  await vi.waitFor(() => expect(panel.querySelector<HTMLElement>('.agent-history-confirmation')!.hidden).toBe(true));
  expect(messages.querySelectorAll('.cui-msg')).toHaveLength(80);
  expect(messages.querySelector('.cui-msg')).toBe(first);
  expect(messages.querySelector('.cui-copy')).toBe(copy);
  expect(messages.scrollTop).toBe(150);
  expect(input.value).toBe('Keep reading draft');
});

it.each([true, false])(
  'preserves deletion continuity for navigation during awaited deletion: initially current=%s',
  async (initiallyCurrent) => {
    const panel = createAgentPanel();
    const store = state.conversations!;
    const target = store.activeId;
    store.history().save([{ role: 'user', content: 'Target chat' }]);
    panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
    const next = store.activeId;
    store.history().save([{ role: 'user', content: 'Next chat' }]);
    if (initiallyCurrent) openSession(panel, target);
    let finish!: () => void;
    vi.spyOn(store, 'flush').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
    panel.querySelector<HTMLButtonElement>(`.agent-conversation-delete[data-id="${target}"]`)!.click();
    panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    try {
      openSession(panel, next);
      const row = panel.querySelector('.cui-msg-user');
      const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
      input.value = 'New owner draft';
      input.focus();
      finish();
      await vi.waitFor(() =>
        expect(panel.querySelector<HTMLElement>('.agent-history-confirmation')!.hidden).toBe(true),
      );
      expect(store.activeId).toBe(next);
      expect(panel.querySelector('.cui-msg-user')).toBe(row);
      expect(input.value).toBe('New owner draft');
      expect(document.activeElement).toBe(input);
    } finally {
      finish?.();
    }
  },
);

it('reloads replaced history after restore while retaining only the surviving current draft', async () => {
  const panel = createAgentPanel();
  const store = state.conversations!;
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Surviving draft';
  const restore = vi.spyOn(store, 'restoreSaved').mockImplementation(async () => {
    store.history().save([{ role: 'user', content: 'Restored chat' }]);
  });
  panel.querySelector<HTMLButtonElement>('.agent-history-restore')!.click();
  await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-user')?.textContent).toBe('Restored chat'));
  expect(input.value).toBe('Surviving draft');
  panel.querySelector<HTMLButtonElement>('.agent-history-delete-current')!.click();
  panel.querySelector<HTMLButtonElement>('.agent-history-confirm')!.click();
  await vi.waitFor(() => expect(input.value).toBe(''));
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-user')).toBeNull());
});

it.each(['automatic', 'manual'] as const)(
  'preserves early placeholder typing only during %s history restoration',
  async (reason) => {
    const stored = delayedConversationRepository();
    if (reason === 'automatic') localStorage.setItem('agent_conversation_saving_v2', 'true');
    const panel = createAgentPanel();
    const initial = activeSession();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Keep this draft';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (reason === 'manual') {
      await Promise.resolve();
      expect(stored.repository.load).not.toHaveBeenCalled();
      panel.querySelector<HTMLButtonElement>('.agent-history-restore')!.click();
    }
    await vi.waitFor(() => expect(stored.repository.load).toHaveBeenCalledOnce());
    stored.finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-msg-user')?.textContent).toBe('Saved chat'));
    expect(activeSession()).toBe(stored.id);
    expect(state.conversations!.list().some((item) => item.id === initial)).toBe(false);
    panel.querySelector<HTMLButtonElement>('.agent-history-toggle')!.click();
    panel
      .querySelector<HTMLElement>('.agent-history-view')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(input.value).toBe(reason === 'automatic' ? 'Keep this draft' : '');
  },
);

it('keeps a different displayed draft owner created while automatic history hydration is pending', async () => {
  const stored = delayedConversationRepository();
  localStorage.setItem('agent_conversation_saving_v2', 'true');
  const panel = createAgentPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Initial placeholder draft';
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  const current = activeSession();
  input.value = 'New owner draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(stored.repository.load).toHaveBeenCalledOnce());
  stored.finish();
  await vi.waitFor(() => expect(state.conversations!.saving).toBe(true));
  expect(activeSession()).toBe(current);
  expect(input.value).toBe('New owner draft');
  openSession(panel, stored.id);
  expect(input.value).toBe('');
  openSession(panel, current);
  expect(input.value).toBe('New owner draft');
});

it.each(['running', 'stopped', 'scope-changed'] as const)(
  'retains the original pending owner through initial history hydration: %s',
  async (mode) => {
    const stored = delayedConversationRepository();
    localStorage.setItem('agent_conversation_saving_v2', 'true');
    state.ready = true;
    state.editorReady = true;
    state.toolContext = 'word';
    state.semanticResponse = '{"task":"chat","language":"en"}';
    if (mode === 'scope-changed') state.source = 'Original selected source';
    let finishRouting!: () => void;
    state.semanticGate = new Promise<void>((resolve) => {
      finishRouting = resolve;
    });
    const panel = createPreparedPanel();
    document.body.append(panel);
    const original = activeSession();
    const text = 'Tell me a brief story';
    enterQueueDraft(panel, text);
    await vi.waitFor(() => expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentRoutingRequest')));
    expect(state.conversations!.history().load()).toEqual([]);
    if (mode === 'stopped') {
      panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
      finishRouting();
      await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    } else if (mode === 'scope-changed') state.targetCurrent = false;
    stored.finish();
    await vi.waitFor(() => expect(state.conversations!.saving).toBe(true));
    expect(state.conversations!.list().some((item) => item.id === original)).toBe(true);
    expect(activeSession()).toBe(original);
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe(text);
    expect(state.conversations!.history().load()).toEqual([]);
    expect(stored.repository.save.mock.calls.every(([data]) => !JSON.stringify(data).includes(text))).toBe(true);
    if (mode !== 'stopped') finishRouting();
    if (mode === 'running') {
      await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
      expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
    } else {
      await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
      panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
      expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe(text);
      expect(state.conversations!.history().load()).toEqual([]);
    }
    expect(stored.repository.save.mock.calls.every(([data]) => !JSON.stringify(data).includes('recoverOnly'))).toBe(
      true,
    );
  },
);

it('keeps an accepted first answer active while initial history hydration finishes', async () => {
  const stored = delayedConversationRepository();
  localStorage.setItem('agent_conversation_saving_v2', 'true');
  state.ready = true;
  let finishAnswer!: () => void;
  let aborted = false;
  state.queueStream = (_text, _delta, signal) =>
    new Promise((resolve) => {
      finishAnswer = resolve;
      signal?.addEventListener('abort', () => {
        aborted = true;
      });
    });
  const panel = createPreparedPanel();
  const original = activeSession();
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(finishAnswer).toBeTypeOf('function'));
  stored.finish();
  await vi.waitFor(() => expect(state.conversations!.saving).toBe(true));
  expect(activeSession()).toBe(original);
  expect(aborted).toBe(false);
  finishAnswer();
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
});

it('executes queued drafts in FIFO order and echoes them only after the active host turn settles', async () => {
  state.ready = true;
  const calls: string[] = [];
  const releases: Array<() => void> = [];
  state.queueStream = (text) =>
    new Promise((resolve) => {
      calls.push(text);
      releases.push(resolve);
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  enterQueueDraft(panel, 'Hi');
  enterQueueDraft(panel, 'Hey');
  expect(calls).toEqual(['Hello']);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(2);
  expect([...panel.querySelectorAll('.cui-msg-user')].map((row) => row.textContent)).toEqual(['Hello']);
  releases[0]();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi']));
  releases[1]();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi', 'Hey']));
  releases[2]();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
});

it('pauses queued requests after Stop, accepts new drafts while paused, and resumes only explicitly', async () => {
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
  panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  enterQueueDraft(panel, 'Hey');
  expect(calls).toHaveLength(1);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(2);
  panel.querySelector<HTMLButtonElement>('.agent-queue-resume')!.click();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi']));
});

it('retains stale original scopes for explicit editing and never overwrites an occupied composer', async () => {
  state.ready = true;
  let release!: () => void;
  state.queueStream = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  state.editorReady = true;
  state.source = 'Original selected source';
  state.semanticResponse = '{"task":"chat","language":"en"}';
  enterQueueDraft(panel, 'Explain the selected source');
  state.targetCurrent = false;
  release();
  await vi.waitFor(() => expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'My occupied draft';
  input.dispatchEvent(new Event('input'));
  panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
  expect(input.value).toBe('My occupied draft');
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
  expect(panel.textContent).toContain(t('agentQueueComposerOccupied'));
  input.value = '';
  input.dispatchEvent(new Event('input'));
  panel.querySelector<HTMLButtonElement>('.agent-queue-edit')!.click();
  expect(input.value).toBe('Explain the selected source');
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(0);
});

it('lets a fresh Send after Stop start normally when no older pending request remains', async () => {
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
  panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  enterQueueDraft(panel, 'Hi');
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi']));
});

it('promotes Send now once and waits for the previous host submit to settle', async () => {
  state.ready = true;
  const calls: string[] = [];
  let finish!: () => void;
  let aborts = 0;
  state.queueStream = (text, _delta, signal) =>
    new Promise((resolve) => {
      calls.push(text);
      finish = resolve;
      signal?.addEventListener('abort', () => aborts++, { once: true });
    });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Hello');
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  enterQueueDraft(panel, 'Hi');
  enterQueueDraft(panel, 'Hey');
  panel.querySelectorAll<HTMLButtonElement>('.agent-queue-send-now')[1].click();
  panel.querySelectorAll<HTMLButtonElement>('.agent-queue-send-now')[0].click();
  expect(aborts).toBe(1);
  expect(calls).toEqual(['Hello']);
  finish();
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hey']));
  expect([...panel.querySelectorAll('.agent-queue-text')].map((row) => row.textContent)).toEqual(['Hi']);
});

it('holds pending work through review Apply in flight and advances only on its verified settlement', async () => {
  state.ready = true;
  state.toolContext = 'slide';
  state.editorReady = true;
  state.editorKind = 'slide';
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
  expect(calls).toEqual([]);
  expect(panel.querySelectorAll('.agent-queue-entry')).toHaveLength(1);
  let finish!: (outcome: 'verified') => void;
  state.apply.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  expect(panel.querySelector('.agent-plan-preview')?.getAttribute('data-state')).toBe('applying');
  enterQueueDraft(panel, 'Hi');
  expect(calls).toEqual([]);
  finish('verified');
  await vi.waitFor(() => expect(calls).toEqual(['Hello', 'Hi']));
});

it.each(['cancelled', 'failed', 'sent'] as const)('pauses older pending work after review %s', async (status) => {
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
  if (status === 'cancelled') panel.querySelector<HTMLElement>('.agent-plan-cancel')!.click();
  else {
    state.apply.mockImplementationOnce(async () => {
      if (status === 'failed') throw new Error('write failed');
      return 'sent';
    });
    panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  }
  await vi.waitFor(() => expect(panel.querySelector('.agent-queue-resume')?.hasAttribute('hidden')).toBe(false));
  expect(calls).toEqual([]);
  enterQueueDraft(panel, 'Hi');
  expect(calls).toEqual([]);
});

it('prioritizes explicit Refine without executing its old suggestion or unrelated pending work', async () => {
  state.ready = true;
  state.toolContext = 'slide';
  state.editorKind = 'slide';
  state.editorReady = true;
  state.toolPlan
    .mockResolvedValueOnce({ tool: 'add_slide_text', input: { text: 'First' }, readOnly: false })
    .mockResolvedValueOnce({ tool: 'add_slide_text', input: { text: 'Replacement' }, readOnly: false });
  const panel = createPreparedPanel();
  document.body.append(panel);
  enterQueueDraft(panel, 'Add a new text box on the current slide with this exact plain text: First');
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
  enterQueueDraft(panel, 'Hello');
  panel.querySelector<HTMLElement>('.agent-plan-refine')!.click();
  enterQueueDraft(panel, 'Change the suggestion text to Replacement');
  await vi.waitFor(() => expect(panel.querySelectorAll('.agent-plan-preview')).toHaveLength(2));
  expect(panel.querySelector('.agent-plan-preview:last-child')?.getAttribute('data-state')).toBe('pending');
  expect(state.apply).not.toHaveBeenCalled();
  expect([...panel.querySelectorAll('.agent-queue-text')].map((row) => row.textContent)).toEqual(['Hello']);
});
