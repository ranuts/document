import {
  state,
  createPreparedPanel,
  activeSession,
  openSession,
  allowBrowserLocalWriting,
  createAgentPanel,
  t,
  getEndpointKey,
  createHistoryStorage,
  ChatView,
  rememberModelSource,
} from './helpers/agent-panel-loading-harness';
import { expect, it, vi } from 'vitest';

it('previews a model-selected document operation before applying', async () => {
  state.ready = true;
  state.toolPlan.mockResolvedValue({ tool: 'slide_action', input: { action: 'add' }, readOnly: false });
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Create another slide using this layout';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-content')).not.toBeNull());
  expect(state.apply).not.toHaveBeenCalled();
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
  expect(state.toolPlan.mock.calls[0][2]).toEqual({ kind: 'slide', page: 1 });
  const preview = panel.querySelector<HTMLElement>('.agent-plan-preview')!;
  await vi.waitFor(() => expect(preview.dataset.state).toBe('verified'));
  expect(preview.querySelector('[role="status"]')?.textContent).toBe(t('agentChangeVerified'));
  expect(preview.querySelector<HTMLElement>('.agent-plan-receipt-undo')?.hidden).toBe(true);
});

it.each(['webllm', 'wllama'] as const)('uses the actual %s backend to choose tool prompt caching', async (backend) => {
  state.ready = true;
  state.activeBackend = backend;
  state.toolPlan.mockResolvedValue({ tool: 'get_presentation_text', input: {}, readOnly: true });
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalledOnce());
  expect(state.toolPlan.mock.calls[0][4]).toEqual({ stableCapabilityPrefix: backend === 'wllama' });
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
});

it('clears loaded runtime feedback when a failed operation retires its provider', async () => {
  state.ready = true;
  state.toolPlan.mockImplementation(async () => {
    state.ready = false;
    state.cached = false;
    state.cacheChecks.mockClear();
    state.editorKind = 'word';
    state.deleteCache.mockReset().mockResolvedValue(undefined);
    throw new WebAssembly.RuntimeError('Length out of range of buffer');
  });
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  const configure = panel.querySelector<HTMLButtonElement>('.agent-configure')!;
  expect(configure).toBeNull();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentLoadModel'));
  expect(panel.querySelector('.agent-model-status')?.textContent).toBe('');
  expect(configure).toBeNull();
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  expect(panel.querySelector('.agent-configure')).toBeNull();
  state.preload.mockImplementationOnce(async () => {
    state.ready = true;
  });
  panel.querySelector<HTMLButtonElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  expect(panel.querySelector('.agent-configure')).toBeNull();
});

it('preserves raw tool request whitespace through planning and the transcript', async () => {
  state.ready = true;
  state.toolPlan.mockResolvedValue({ tool: 'slide_action', input: { action: 'add' }, readOnly: false });
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  const request = '  Insert exactly:\n  Alex  \n';
  input.value = request;
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalledOnce());
  expect(state.toolPlan.mock.calls[0][1]).toBe(request);
  expect(panel.querySelector('.cui-msg-user')?.textContent).toBe(request);
});

it('identifies model download failures and retries without exposing network internals', async () => {
  state.preload.mockRejectedValueOnce(new Error('Failed to fetch https://private-model.example/secret'));
  const panel = createPreparedPanel();
  await vi.waitFor(() =>
    expect(panel.querySelector('.cui-msg-error')?.textContent).toContain(t('agentModelLoadFailed')),
  );
  expect(panel.querySelector('.cui-msg-error')?.textContent).not.toContain('private-model');
  expect(panel.querySelector('.cui-msg-error')?.textContent).not.toContain(t('agentRequestFailed'));
  state.preload.mockImplementationOnce(async () => {
    state.ready = true;
  });
  panel.querySelector<HTMLElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  expect(state.preload).toHaveBeenCalledTimes(2);
});

it('cancels native writing of the previous answer from the visible Stop button', async () => {
  state.toolContext = 'word';
  state.ready = true;
  state.editorReady = true;
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  createHistoryStorage().save([{ role: 'assistant', content: 'Document body', documentArtifact: true }]);
  panel.querySelector<HTMLButtonElement>('.agent-history-import')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-apply')).not.toBeNull());
  createHistoryStorage().clear();
  let finish!: () => void;
  let forwarded: AbortSignal | undefined;
  state.apply.mockImplementationOnce(
    (signal?: AbortSignal) =>
      new Promise<'verified'>((resolve, reject) => {
        forwarded = signal;
        finish = () => resolve('verified');
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  input.value = '写到当前的文档上';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
  panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  try {
    expect(forwarded).toBeInstanceOf(AbortSignal);
    expect(forwarded!.aborted).toBe(true);
    await vi.waitFor(() => expect(state.actionDispose).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
    expect(panel.querySelector('.cui-msg-status')?.textContent).toContain(t('agentStopped'));
    expect(panel.querySelector('.cui-msg-status .cui-restore')).not.toBeNull();
    expect(panel.querySelector('.cui-msg-error')).toBeNull();
  } finally {
    finish();
  }
});

it('does not let late GPU progress replace CPU fallback progress', async () => {
  let finish!: () => void;
  state.preload.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const panel = createPreparedPanel();
  panel.querySelector<HTMLElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  try {
    state.backend?.('webllm');
    state.progress[0]({ text: 'GPU progress', progress: 0.7 });
    const progress = panel.querySelector<HTMLProgressElement>('.agent-model-progress')!;
    expect(progress.value).toBe(0.7);
    state.backend?.('wllama');
    expect(progress.hasAttribute('value')).toBe(false);
    state.cpuProgress?.({ loaded: 40, total: 100 });
    expect(progress.value).toBe(0.4);
    state.cpuProgress?.({ loaded: 100, total: 100 });
    expect(progress.hasAttribute('value')).toBe(false);
    expect(panel.querySelector('.agent-model-status')?.textContent).not.toContain('100%');
    state.progress[0]({ text: 'Late GPU progress', progress: 0.95 });
    expect(progress.hasAttribute('value')).toBe(false);
    expect(panel.querySelector('.agent-model-status')?.textContent).toContain(t('agentUseDevice'));
    expect(panel.querySelector('.agent-panel-note')?.textContent).not.toBe('Late GPU progress');
  } finally {
    finish();
  }
});

it('hides the redundant configure action when the model is ready, retaining settings access', async () => {
  state.ready = true;
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  expect(panel.querySelector('.agent-configure')).toBeNull();
  expect(panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.hidden).toBe(false);
  const provider = panel.querySelector<HTMLSelectElement>('.agent-panel-provider')!;
  provider.value = 'wllama';
  provider.dispatchEvent(new Event('change'));
  expect(panel.querySelector('.agent-configure')).toBeNull();
});

it.each([
  ['Qwen3-1.7B-q4f16_1-MLC', 'Qwen3 · 1.7B'],
  ['my-custom-model-q4', 'my-custom-model-q4'],
])('shows a readable GPU label for %s while retaining the exact ID', async (id, _label) => {
  localStorage.setItem('agent-local-model-id', id);
  state.ready = true;
  state.preload.mockImplementation(async () => {
    state.backend?.('webllm');
  });
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  const status = panel.querySelector<HTMLElement>('.agent-model-status')!;
  expect(status.textContent).toBe(t('agentUseDevice'));
  expect(status.title).toBe(id);
  localStorage.removeItem('agent-local-model-id');
});

it.each(['stop', 'new conversation', 'switch conversation'] as const)(
  'cancels the remaining write when %s occurs during a sequence read',
  async (interruption) => {
    state.ready = true;
    state.toolContext = 'cell';
    state.readText = 'A1:B4\nB2: "30"';
    let finishRead!: (value: string) => void;
    state.apply.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishRead = resolve;
        }),
    );
    const panel = createPreparedPanel();
    const sessions = activeSession;
    const originalSession = sessions();
    if (interruption === 'switch conversation') {
      // History intentionally hides untouched drafts; the return target has prior content.
      state.conversations!.history().save([{ role: 'user', content: 'Previous conversation' }]);
      panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
    }
    const operationSession = sessions();
    const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    mode.value = 'tools';
    mode.dispatchEvent(new Event('change'));
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    const request = '读取 A1:B4 的内容，然后将 B2 设置为 99。';
    input.value = request;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
    const signal = state.apply.mock.calls[0][0] as AbortSignal;
    expect(signal.aborted).toBe(false);
    if (interruption === 'stop') panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
    else if (interruption === 'new conversation') panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
    else {
      openSession(panel, originalSession);
    }
    expect(signal.aborted).toBe(true);
    // Simulate a read that finishes despite cancellation. The second action must still be suppressed.
    finishRead('sent');
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.apply).toHaveBeenCalledOnce();
    expect(state.toolPlan).not.toHaveBeenCalled();
    expect(panel.textContent).not.toContain(t('agentPlanVerified'));
    expect(panel.textContent).not.toContain(t('agentChangeVerified'));
    if (interruption !== 'stop') {
      if (interruption === 'switch conversation') {
        expect(panel.querySelector('.cui-msg-user')?.textContent).toBe('Previous conversation');
        expect(panel.querySelectorAll('.cui-activity, .cui-msg-status')).toHaveLength(0);
      } else expect(panel.querySelectorAll('.cui-msg-user, .cui-activity, .cui-msg-status')).toHaveLength(0);
      openSession(panel, operationSession);
    }
    expect(input.disabled).toBe(false);
    expect(panel.textContent).toContain(request);
    expect(panel.textContent).toContain(t('agentStopped'));
    expect(panel.textContent).toContain('B2: "30"');
  },
);

it('processes Stop after showing an immediate read result and before starting the write', async () => {
  state.ready = true;
  state.toolContext = 'cell';
  state.readText = 'A1:B4\nB2: "30"';
  const panel = createPreparedPanel();
  const observer = new MutationObserver(() => {
    if (!panel.querySelector('.cui-activity')?.textContent?.includes('B2: "30"')) return;
    observer.disconnect();
    panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  });
  observer.observe(panel, { childList: true, subtree: true });
  try {
    const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    mode.value = 'tools';
    mode.dispatchEvent(new Event('change'));
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = '读取 A1:B4 的内容，然后将 B2 设置为 99。';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
    expect(state.apply).toHaveBeenCalledOnce();
    expect(panel.textContent).toContain(t('agentStopped'));
    expect(panel.textContent).not.toContain(t('agentPlanVerified'));
    expect(panel.textContent).not.toContain(t('agentChangeVerified'));
  } finally {
    observer.disconnect();
  }
});

it('retains the completed read and verification error without reporting sequence success', async () => {
  state.ready = true;
  state.toolContext = 'cell';
  state.readText = 'A1:B4\nB2: "30"';
  state.apply
    .mockResolvedValueOnce('sent')
    .mockRejectedValueOnce(new Error('The change could not be verified. Check the document and use Undo if needed.'));
  const panel = createPreparedPanel();
  const sessions = activeSession;
  const originalSession = sessions();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = '读取 A1:B4 的内容，然后将 B2 设置为 "00123"。';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.apply).toHaveBeenCalledTimes(1);
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  await vi.waitFor(() => expect(state.apply).toHaveBeenCalledTimes(2));
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-plan-status')?.textContent).toContain(t('agentPlanUnverified')),
  );
  const check = () => {
    expect(panel.querySelector('.cui-activity')?.textContent).toContain('B2: "30"');
    expect(panel.textContent).not.toContain(t('agentPlanVerified'));
    expect(panel.textContent).not.toContain(t('agentChangeVerified'));
  };
  check();
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  expect(panel.querySelector('.cui-msg-error')).toBeNull();
  openSession(panel, originalSession);
  check();
});

it('waits for the previous runtime to exit before loading the newly selected model', async () => {
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(1));
  let finish!: () => void;
  state.dispose.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const model = panel.querySelector<HTMLSelectElement>('.agent-panel-model')!;
  model.dispatchEvent(new Event('change'));
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await Promise.resolve();
  expect(state.preload).toHaveBeenCalledTimes(1);
  finish();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(2));
});

it('restores the preparation action after runtime cleanup without another input event', async () => {
  state.ready = true;
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-load')?.textContent).toBe(t('agentModelInUse')));
  let finish!: () => void;
  state.dispose.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  const send = panel.querySelector<HTMLButtonElement>('.cui-send')!;
  input.value = 'Hello';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  state.ready = false;
  panel.querySelector('.agent-panel-model')!.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(send.textContent).toBe(t('agentModelReleasing')));
  expect(send.disabled).toBe(true);
  finish();
  await vi.waitFor(() => expect(send.disabled).toBe(false));
  expect(send.textContent).toBe(t('agentLoadModel'));
  expect(input.value).toBe('Hello');
  expect(panel.querySelector('.cui-msg-user')).toBeNull();
  expect(state.preload).toHaveBeenCalledOnce();
});

it('keeps a failed runtime exit from starting a replacement after further model changes', async () => {
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(1));
  state.dispose.mockRejectedValueOnce(new Error('Worker exit failed'));
  const model = panel.querySelector<HTMLElement>('.agent-panel-model')!;
  model.dispatchEvent(new Event('change'));
  await Promise.resolve();
  model.dispatchEvent(new Event('change'));
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() =>
    expect(panel.querySelector('.cui-msg-error')?.textContent).toContain(t('agentModelCleanupFailed')),
  );
  expect(state.preload).toHaveBeenCalledTimes(1);
  expect(state.dispose).toHaveBeenCalledTimes(1);
  model.dispatchEvent(new Event('change'));
  await Promise.resolve();
  await Promise.resolve();
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelCleanupFailed'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'hello';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await Promise.resolve();
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelCleanupFailed'));
});

it('does not load a superseded selection when runtime cleanup finishes', async () => {
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(1));
  let finish!: () => void;
  state.dispose.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const model = panel.querySelector<HTMLElement>('.agent-panel-model')!;
  model.dispatchEvent(new Event('change'));
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  model.dispatchEvent(new Event('change'));
  finish();
  await Promise.resolve();
  await Promise.resolve();
  expect(state.preload).toHaveBeenCalledTimes(1);
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(2));
});

it('shows preparation and allows stopping while the previous runtime is exiting', async () => {
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(1));
  let finish!: () => void;
  state.dispose.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  panel.querySelector('.agent-panel-model')!.dispatchEvent(new Event('change'));
  const load = panel.querySelector<HTMLElement>('.agent-panel-load')!;
  load.click();
  const stop = panel.querySelector<HTMLElement>('.agent-panel-load-stop')!;
  expect(stop.hidden).toBe(false);
  expect(load.hasAttribute('disabled')).toBe(true);
  expect(panel.querySelector('.agent-model-status')?.textContent).toContain(t('agentPreparing'));
  expect(panel.querySelector<HTMLProgressElement>('.agent-model-progress')!.hidden).toBe(false);
  stop.click();
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentStopped'));
  expect(load.hasAttribute('disabled')).toBe(false);
  finish();
  await Promise.resolve();
  await Promise.resolve();
  expect(state.preload).toHaveBeenCalledTimes(1);
  expect(state.dispose).toHaveBeenCalledTimes(1);
  expect(stop.hidden).toBe(true);
  load.click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(2));
});

it('clears loaded feedback when the engine becomes unavailable after chat has finished', async () => {
  state.ready = true;
  state.preload.mockImplementation(async () => state.backend?.('webllm'));
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  const configure = panel.querySelector<HTMLButtonElement>('.agent-configure')!;
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Explain rain formation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent')?.textContent).toContain('answer'));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelector('.agent-model-status')?.textContent).toContain(t('agentUseDevice'));
  state.ready = false;
  state.cached = false;
  state.cacheChecks.mockClear();
  state.editorKind = 'word';
  state.deleteCache.mockReset().mockResolvedValue(undefined);
  state.readonly = false;
  state.unavailable?.();
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentLoadModel'));
  expect(panel.querySelector('.agent-model-status')?.textContent).toBe('');
  expect(configure).toBeNull();
  expect(panel.querySelector('.cui-msg-agent')?.textContent).toContain('answer');
});

it('ignores an unavailable notification from a replaced model', async () => {
  state.ready = true;
  state.preload.mockImplementation(async () => state.backend?.('webllm'));
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  const previous = state.unavailable;
  expect(previous).toBeTypeOf('function');
  const model = panel.querySelector<HTMLSelectElement>('.agent-panel-model')!;
  model.value = 'Qwen3-4B-q4f16_1-MLC';
  model.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(panel.querySelector<HTMLButtonElement>('.agent-panel-load')!.disabled).toBe(false));
  panel.querySelector<HTMLButtonElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(state.unavailable).not.toBe(previous));
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  const status = panel.querySelector('.agent-model-status')?.textContent;
  previous?.();
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded'));
  expect(panel.querySelector('.agent-model-status')?.textContent).toBe(status);
});

it('ignores old loading progress after switching to a different task model', async () => {
  localStorage.clear();
  localStorage.setItem('agent-local-model-id', 'custom-model-q4');
  localStorage.setItem(
    'agent-task-models',
    JSON.stringify({ version: 1, tasks: { rewrite: { backend: 'webllm', model: 'Qwen3-4B-q4f16_1-MLC' } } }),
  );
  let complete: () => void = () => {};
  state.preload.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-load')?.hasAttribute('disabled')).toBe(true));
  const oldProgress = state.progress[0];
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  oldProgress({ text: 'Stale model progress', progress: 0.9 });
  complete();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(panel.querySelector('.agent-panel-note')?.textContent).not.toBe('Stale model progress');
  expect(panel.querySelector('.agent-panel-note')?.textContent).not.toBe(t('agentModelLoaded'));
  expect(panel.querySelector('.agent-panel-load')?.hasAttribute('disabled')).toBe(false);
  localStorage.removeItem('agent-task-models');
  localStorage.removeItem('agent-local-model-id');
});

it('keeps endpoint keys isolated when switching cloud kinds', () => {
  const slot = 'agent_endpoint_key_';
  localStorage.setItem(slot + 'anthropic', 'anthropic-key');
  localStorage.setItem(slot + 'gemini', 'gemini-key');
  try {
    const panel = createPreparedPanel();
    const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
    const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
    kind.value = 'anthropic';
    kind.dispatchEvent(new Event('change'));
    expect(key.value).toBe('anthropic-key');
    kind.value = 'gemini';
    kind.dispatchEvent(new Event('change'));
    expect(key.value).toBe('gemini-key');
    expect(getEndpointKey('anthropic')).toBe('anthropic-key');
  } finally {
    localStorage.removeItem(slot + 'anthropic');
    localStorage.removeItem(slot + 'gemini');
  }
});

it('discards a pending endpoint connection after its destination changes', async () => {
  let finish!: (response: Response) => void;
  const fetchMock = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  try {
    const panel = createPreparedPanel();
    const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
    model.value = 'old-model';
    model.dispatchEvent(new Event('change'));
    const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
    connect.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    model.value = 'new-model';
    model.dispatchEvent(new Event('change'));
    finish(new Response(JSON.stringify({ models: [{ name: 'old-model' }] })));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(connect.textContent).toBe(t('agentEndpointConnect'));
    expect(panel.querySelector('.agent-panel-write-destination')?.textContent).toContain(
      t('agentWriteNeedsDestination'),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  ['Unavailable', 'agentEndpointFailed'],
  ['Failed to fetch', 'agentServiceNetworkFailed'],
] as const)('keeps actionable endpoint connection guidance for %s visible in settings', async (reason, key) => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(reason)));
  try {
    const panel = createPreparedPanel();
    const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
    model.value = 'model';
    model.dispatchEvent(new Event('change'));
    panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
    await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t(key)));
    expect(panel.querySelector('.agent-panel-endpoint-status')?.textContent).toBe(t(key));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('generates copyable writing in read-only mode without creating a write action', async () => {
  state.ready = true;
  state.readonly = true;
  state.editorReady = true;
  state.editorReady = true;
  state.source = 'Original';
  state.writing.mockResolvedValue('Copyable suggestion');
  allowBrowserLocalWriting();
  const panel = createPreparedPanel();
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Simplify';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent')?.textContent).toContain('Copyable suggestion'));
  expect(panel.querySelector('.agent-plan-apply')).toBeNull();
  expect(panel.querySelector('.cui-apply')).toBeNull();
  expect(panel.querySelector('.cui-copy')).not.toBeNull();
  expect(state.apply).not.toHaveBeenCalled();
});

it.each(['word', 'cell', 'slide'] as const)(
  'naturally routes a rewrite with %s selection into a reviewable proposal',
  async (kind) => {
    state.ready = true;
    state.editorReady = true;
    state.editorKind = kind;
    state.source = 'Original selected text';
    state.writing.mockResolvedValue('Refined selected text');
    allowBrowserLocalWriting();
    const panel = createPreparedPanel();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Rewrite selected text clearly';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() =>
      expect(panel.querySelector('.agent-plan-content')?.textContent).toBe('Refined selected text'),
    );
    expect(state.writing.mock.calls[0][1]).toMatchObject({ task: 'rewrite', text: state.source });
    expect(state.apply).not.toHaveBeenCalled();
    panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
    await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
  },
);

it('loads a remembered mirror from real settings and keeps same-id official cache deletion independent', async () => {
  const mirror = {
    id: state.cachedModel,
    label: 'Saved mirror source',
    modelUrl: '/models/mirror/',
    modelLibUrl: '/models/mirror.wasm',
  };
  rememberModelSource(mirror);
  state.cached = true;
  state.ready = true;
  const panel = createAgentPanel();
  const inventory = panel.querySelector<HTMLDetailsElement>('.agent-model-cache')!;
  inventory.open = true;
  inventory.dispatchEvent(new Event('toggle'));
  const row = (label: string) =>
    [...inventory.querySelectorAll<HTMLElement>('.agent-model-cache-row')].find((item) =>
      item.textContent?.startsWith(label),
    );
  await vi.waitFor(() => expect(row(mirror.label)).toBeDefined());
  row(mirror.label)!.querySelector<HTMLElement>('.agent-cache-use')!.click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
  expect(state.loadedSources.at(-1)).toMatchObject({
    model: mirror.id,
    modelUrl: mirror.modelUrl,
    modelLibUrl: mirror.modelLibUrl,
  });
  expect(localStorage.getItem('agent-local-model-url')).toBe(mirror.modelUrl);
  expect(localStorage.getItem('agent-local-model-lib')).toBe(mirror.modelLibUrl);
  await vi.waitFor(() =>
    expect(row(mirror.label)?.querySelector('.agent-cache-use')?.hasAttribute('disabled')).toBe(true),
  );
  const official = row('Qwen3 · 4B')!;
  expect(official.querySelector('.agent-cache-use')?.hasAttribute('disabled')).toBe(false);
  const disposals = state.dispose.mock.calls.length;
  const remove = official.querySelector<HTMLElement>('.agent-cache-delete')!;
  remove.click();
  remove.click();
  await vi.waitFor(() => expect(state.deleteCache).toHaveBeenCalledWith(mirror.id, {}));
  expect(state.dispose.mock.calls).toHaveLength(disposals);
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded'));
  await vi.waitFor(() => expect(inventory.contains(official)).toBe(false));
  row('Qwen3 · 4B')!.querySelector<HTMLElement>('.agent-cache-use')!.click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(2));
  expect(state.loadedSources.at(-1)).toMatchObject({ model: mirror.id, modelUrl: undefined, modelLibUrl: undefined });
  expect(state.dispose.mock.calls.length).toBeGreaterThan(disposals);
});

it('requires confirmation and completed unload before deleting the running cached model', async () => {
  state.ready = true;
  state.cached = true;
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  await vi.waitFor(() => expect(panel.querySelector('.agent-cache-delete')).not.toBeNull());
  const remove = panel.querySelector<HTMLElement>('.agent-cache-delete')!;
  remove.click();
  expect(state.deleteCache).not.toHaveBeenCalled();
  let release!: () => void;
  state.dispose.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  remove.click();
  await Promise.resolve();
  expect(state.deleteCache).not.toHaveBeenCalled();
  release();
  await vi.waitFor(() => expect(state.deleteCache).toHaveBeenCalledOnce());
});

it('does not delete caches when runtime unload fails', async () => {
  state.ready = true;
  state.cached = true;
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
  await vi.waitFor(() => expect(panel.querySelector('.agent-cache-delete')).not.toBeNull());
  state.dispose.mockRejectedValueOnce(new Error('unload failed'));
  const remove = panel.querySelector<HTMLElement>('.agent-cache-delete')!;
  remove.click();
  remove.click();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-model-cache')?.textContent).toContain(t('agentModelCleanupFailed')),
  );
  expect(state.deleteCache).not.toHaveBeenCalled();
});

it('marks a loaded local model ready and prevents redundant loading', async () => {
  state.preload.mockImplementation(async () => {
    state.ready = true;
  });
  const panel = createPreparedPanel();
  const button = panel.querySelector<HTMLElement>('.agent-panel-load')!;
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(button.textContent).toBe(t('agentModelInUse')));
  expect(button.hasAttribute('disabled')).toBe(true);
  button.click();
  expect(state.preload).toHaveBeenCalledOnce();
});

it('allows the main button to warm a cached model in a new spreadsheet page', async () => {
  state.cached = true;
  state.editorKind = 'cell';
  state.preload.mockImplementation(async () => {
    state.ready = true;
  });
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
  expect(panel.querySelector('.agent-panel-load')!.textContent).toBe(t('agentModelInUse'));
});

it('warms a downloaded model directly from chat, preserving the draft without sending it', async () => {
  state.cached = true;
  localStorage.setItem('agent-local-preset', 'Qwen3-4B-q4f16_1-MLC');
  state.preload.mockImplementation(async () => {
    state.ready = true;
  });
  const panel = createAgentPanel({ externalEntry: true });
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Keep my request';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const resume = panel.querySelector<HTMLButtonElement>('.agent-prepare-action');
  expect(resume).not.toBeNull();
  await vi.waitFor(() => expect(resume!.textContent).toBe(t('agentResumeModel')));
  resume!.click();
  resume!.click();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-load')?.textContent).toBe(t('agentModelInUse')));
  expect(state.preload).toHaveBeenCalledOnce();
  expect(panel.dataset.view).toBe('chat');
  expect(input.value).toBe('Keep my request');
  expect(state.generate).not.toHaveBeenCalled();
});

it.each(['给选中的文字进行润色', '润色选中的文字', 'Hello', 'Polish the selected text'])(
  'offers model preparation consistently for %s',
  async (request) => {
    allowBrowserLocalWriting();
    state.cached = true;
    state.editorReady = true;
    state.source = 'Selected text';
    state.semanticResponse = '{"task":"chat","language":"en"}';
    localStorage.setItem('agent-local-preset', 'Qwen3-4B-q4f16_1-MLC');
    let release!: () => void;
    state.preload.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      state.ready = true;
    });
    const panel = createAgentPanel({ externalEntry: true });
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = request;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const send = panel.querySelector<HTMLButtonElement>('.cui-send')!;
    await vi.waitFor(() => expect(send.textContent).toBe(t('agentResumeModel')));
    expect(send.disabled).toBe(false);
    send.click();
    try {
      await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
      expect(input.value).toBe(request);
      expect(send.disabled).toBe(true);
      expect(panel.querySelector('.cui-msg-user')).toBeNull();
    } finally {
      release?.();
      await vi.waitFor(() => expect(send.disabled).toBe(false));
      await vi.waitFor(() => expect(send.getAttribute('aria-label')).toBe(t('agentSend')));
    }
    expect(panel.querySelector('.cui-msg-user')).toBeNull();
    send.click();
    await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
    expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  },
);

it('reconnects a remembered service directly from chat without submitting a draft', async () => {
  localStorage.setItem(
    'agent-writing-endpoint',
    JSON.stringify({ version: 1, kind: 'loopback', baseUrl: 'http://localhost:11434', model: 'model' }),
  );
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ models: [{ name: 'model' }] })));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const panel = createAgentPanel({ externalEntry: true });
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Unsent draft';
    const resume = panel.querySelector<HTMLButtonElement>('.agent-prepare-action');
    expect(resume).not.toBeNull();
    expect(resume!.textContent).toBe(t('agentReconnectService'));
    resume!.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(panel.dataset.view).toBe('chat');
    expect(input.value).toBe('Unsent draft');
    expect(fetchMock.mock.calls[0][0]).toContain('/tags');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('uses one advanced disclosure and no extra disclosure for the chosen service form', () => {
  const panel = createAgentPanel();
  expect(panel.querySelector('.agent-service-section')?.tagName).not.toBe('DETAILS');
  expect(panel.querySelector('.agent-preferences details')).toBeNull();
});

it('keeps the prepared model when the editor changes in the same page', async () => {
  state.cached = true;
  state.preload.mockImplementation(async () => {
    state.ready = true;
  });
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-load')!.textContent).toBe(t('agentModelInUse')));
  state.editorKind = 'cell';
  window.dispatchEvent(new Event('document:content-ready'));
  expect(state.dispose).not.toHaveBeenCalled();
  expect(state.preload).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(panel.querySelector('.agent-cache-use')!.textContent).toBe(t('agentModelInUse')));
  const use = panel.querySelector<HTMLElement>('.agent-cache-use')!;
  expect(use.hasAttribute('disabled')).toBe(true);
  use.click();
  expect(state.preload).toHaveBeenCalledOnce();
  expect(state.dispose).not.toHaveBeenCalled();
});

it('lets a ready semantic planner handle a slide request outside the fixed shortcut grammar', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'slide';
  state.routing.mockResolvedValue({ task: 'tools', language: 'zh-CN' });
  const panel = createAgentPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  for (const [selector, value] of [
    ['.agent-panel-endpoint-url', 'https://api.example.com/v1'],
    ['.agent-panel-endpoint-model', 'gpt-4o-mini'],
    ['.agent-panel-endpoint-key', 'sk-test'],
  ]) {
    const field = panel.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event('change'));
  }
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  input.value = '在当前幻灯片新增文本框，内容为：秋天的故事';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.routing).toHaveBeenCalled());
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalled());
  expect(panel.textContent).not.toContain('请明确操作范围');
});

it('sends current-editor native tools and displays a proposal without executing it', async () => {
  state.nativeEndpoint = true;
  state.editorReady = true;
  state.editorKind = 'slide';
  state.toolContext = 'slide';
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const native = body.tools?.length;
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: native
              ? {
                  content: null,
                  tool_calls: [
                    {
                      id: 'native-1',
                      type: 'function',
                      function: {
                        name: 'add_slide_text',
                        arguments: JSON.stringify({ text: 'Native slide text' }),
                      },
                    },
                  ],
                }
              : { content: 'connected' },
            finish_reason: native ? 'tool_calls' : 'stop',
          },
        ],
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    const panel = createAgentPanel();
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
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    mode.value = 'tools';
    mode.dispatchEvent(new Event('change'));
    input.value = 'Put a title on this slide';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(panel.querySelector('.agent-plan-apply')).not.toBeNull());
    await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).not.toBeNull());
    const request = fetchMock.mock.calls
      .map(([, init]) => JSON.parse(String(init.body)))
      .find((body) => body.tools?.length);
    expect(request.tools.some((tool: { function: { name: string } }) => tool.function.name === 'add_slide_text')).toBe(
      true,
    );
    expect(request.tools.some((tool: { function: { name: string } }) => tool.function.name === 'set_cell')).toBe(false);
    expect(state.apply).not.toHaveBeenCalled();
    expect(state.toolPlan).not.toHaveBeenCalled();
    expect(state.routing).not.toHaveBeenCalled();
    panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
    await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
  } finally {
    vi.unstubAllGlobals();
  }
});

it('requires review for a model-selected numeric fill even if the target is empty', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'cell';
  state.toolContext = 'cell';
  state.routing.mockResolvedValue({ task: 'tools', language: 'en' });
  state.toolPlan.mockResolvedValue({ tool: 'fill_series', input: { cell: 'A1', first: 1, last: 10 }, readOnly: false });
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  input.value = 'Create a numeric series';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-apply')).not.toBeNull());
  expect(state.apply).not.toHaveBeenCalled();
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
});

it('preserves a failed routing request and lets the next Excel question start fresh', async () => {
  state.ready = true;
  state.editorReady = true;
  state.editorKind = 'cell';
  state.toolContext = 'cell';
  state.semanticResponse = '{"task":"compose","language":"en"}';
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  input.value = 'Explain the available editing features';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-error')).not.toBeNull());
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
  expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Explain the available editing features');
  expect(state.conversations!.history().load()).toEqual([]);
  panel.querySelector<HTMLButtonElement>('.agent-queue-remove')!.click();
  expect(panel.querySelector('.cui-msg-error')?.textContent).not.toContain(t('agentWordOnly'));
  expect(state.apply).not.toHaveBeenCalled();
  state.semanticResponse = '{"task":"chat","language":"en"}';
  input.value = '你好';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  expect(panel.querySelectorAll('.cui-msg-error')).toHaveLength(1);
  expect(state.apply).not.toHaveBeenCalled();
});

it('preserves an unexecuted suggestion after stopping refinement and ignores a late replacement', async () => {
  state.ready = true;
  state.editorReady = true;
  state.routing.mockResolvedValue({ task: 'tools', language: 'en' });
  state.toolPlan.mockResolvedValueOnce({ tool: 'add_slide_text', input: { text: 'Original draft' }, readOnly: false });
  let resolve!: (plan: unknown) => void;
  const late = new Promise((done) => {
    resolve = done;
  });
  state.toolPlan.mockReturnValueOnce(late);
  const panel = createPreparedPanel();
  document.body.append(panel);
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Add text to the slide';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
  const original = panel.querySelector<HTMLElement>('.agent-plan-preview')!;
  original.querySelector<HTMLElement>('.agent-plan-refine')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  input.value = 'Shorten this suggestion';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalledTimes(2));
  const signal = state.toolPlan.mock.calls[1][3] as AbortSignal;
  panel.querySelector<HTMLElement>('.cui-send-stop')!.click();
  expect(signal.aborted).toBe(true);
  resolve({ tool: 'add_slide_text', input: { text: 'Late replacement' }, readOnly: false });
  await vi.waitFor(() => expect(original.hasAttribute('aria-busy')).toBe(false));
  expect(original.dataset.state).toBe('pending');
  expect(original.querySelector('.agent-plan-apply')?.hasAttribute('disabled')).toBe(false);
  expect(panel.querySelectorAll('.agent-plan-preview')).toHaveLength(1);
  expect(panel.textContent).not.toContain('Late replacement');
  expect(state.apply).not.toHaveBeenCalled();
});

it('does not claim an unchanged suggestion is available after the document changes during refinement', async () => {
  state.ready = true;
  state.editorReady = true;
  state.routing.mockResolvedValue({ task: 'tools', language: 'en' });
  state.toolPlan.mockResolvedValueOnce({ tool: 'add_slide_text', input: { text: 'Original draft' }, readOnly: false });
  let reject!: (error: Error) => void;
  state.toolPlan.mockReturnValueOnce(
    new Promise((_done, fail) => {
      reject = fail;
    }),
  );
  const panel = createPreparedPanel();
  document.body.append(panel);
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Add text to the slide';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-plan-preview[data-state=pending]')).not.toBeNull());
  panel.querySelector<HTMLElement>('.agent-plan-refine')!.click();
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  input.value = 'Shorten this suggestion';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalledTimes(2));
  state.targetCurrent = false;
  reject(new Error('agentProposalUnchanged'));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.textContent).not.toContain(t('agentProposalUnchanged'));
  expect(panel.textContent).toContain(t('agentPlanExpired'));
  expect(panel.querySelector('.agent-plan-preview')?.getAttribute('data-state')).toBe('expired');
  expect(state.apply).not.toHaveBeenCalled();
});

it.each(['chat', 'tools'] as const)('keeps connected-service readiness accurate in %s mode', async (mode) => {
  const panel = createAgentPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'probe';
  model.dispatchEvent(new Event('change'));
  key.value = 'synthetic-key';
  key.dispatchEvent(new Event('change'));
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = mode;
  task.dispatchEvent(new Event('change'));
  const connect = panel.querySelector<HTMLElement>('.agent-panel-endpoint-connect')!;
  connect.click();
  await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
  const readiness = panel.querySelector('.agent-readiness [role="status"]')!;
  expect(readiness.textContent).toBe('');
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Hello';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(panel.querySelector('.cui-send')?.hasAttribute('disabled')).toBe(false);
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  window.dispatchEvent(new Event('offline'));
  expect(readiness.textContent).toBe(t('agentOfflineFeaturesHint'));
  expect(panel.querySelector('.cui-send')?.hasAttribute('disabled')).toBe(true);
  expect(panel.querySelector('.agent-panel-write-destination')?.textContent).toContain(
    t('agentWriteDestinationOfflineUnavailable'),
  );
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.dispatchEvent(new Event('online'));
  expect(readiness.textContent).toBe('');
  connect.click();
  expect(readiness.textContent).toBe(t('agentPrepareRequired'));
  expect(panel.querySelector('.agent-panel-write-destination')?.textContent).not.toContain(
    t('agentWriteDestinationDevice'),
  );
});

it('keeps a connected local service available for editing while offline', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ models: [{ name: 'probe' }] }))),
  );
  try {
    const panel = createAgentPanel();
    const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
    model.value = 'probe';
    model.dispatchEvent(new Event('change'));
    const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    task.value = 'tools';
    task.dispatchEvent(new Event('change'));
    const connect = panel.querySelector<HTMLElement>('.agent-panel-endpoint-connect')!;
    connect.click();
    await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    window.dispatchEvent(new Event('offline'));
    expect(panel.querySelector('.agent-readiness')?.textContent).toBe('');
    expect(panel.querySelector('.agent-panel-write-destination')?.textContent).toContain(
      t('agentWriteDestinationDevice'),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps retired model downloads removable without offering to use them', async () => {
  state.cached = true;
  state.cachedModel = 'Qwen3-1.7B-q4f16_1-MLC';
  const panel = createAgentPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-cache-delete')).not.toBeNull());
  const row = panel.querySelector<HTMLElement>('.agent-model-cache-row')!;
  expect(row.textContent).toContain('Qwen3 · 1.7B');
  expect(row.querySelector('.agent-cache-use')).toBeNull();
  const remove = row.querySelector<HTMLElement>('.agent-cache-delete')!;
  remove.click();
  expect(state.deleteCache).not.toHaveBeenCalled();
  remove.click();
  await vi.waitFor(() => expect(state.deleteCache).toHaveBeenCalledWith('Qwen3-1.7B-q4f16_1-MLC', {}));
  expect(state.preload).not.toHaveBeenCalled();
});

it('retains the use and delete actions for a cached custom CPU model', async () => {
  state.cpuCached = true;
  const panel = createAgentPanel();
  await vi.waitFor(() => expect(panel.querySelector('.agent-model-cache-row')).not.toBeNull());
  const row = panel.querySelector<HTMLElement>('.agent-model-cache-row')!;
  expect(row.textContent).toContain('cpu-model.gguf');
  expect(row.querySelector('.agent-cache-use')?.textContent).toBe(t('agentUseModel'));
  expect(row.querySelector('.agent-cache-use')?.hasAttribute('disabled')).toBe(false);
  expect(row.querySelector('.agent-cache-delete')).not.toBeNull();
});

it.each(['cancel', 'target'] as const)('discards a late grounded answer after %s changes', async (change) => {
  state.ready = true;
  state.readText = 'Budget is 120';
  state.toolPlan.mockResolvedValue({ tool: 'get_presentation_text', input: {}, readOnly: true });
  let finish!: (text: string) => void;
  state.readAnswer.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read this presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.readAnswer).toHaveBeenCalled());
  if (change === 'target') state.targetCurrent = false;
  else panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  finish('LATE ANSWER');
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.textContent).not.toContain('LATE ANSWER');
  expect(state.apply).toHaveBeenCalledTimes(1);
});

it('shows the grounded answer without leading model reasoning protocol', async () => {
  state.ready = true;
  state.readText = 'Budget is 120';
  state.toolPlan.mockResolvedValue({ tool: 'get_presentation_text', input: {}, readOnly: true });
  state.readAnswer.mockResolvedValue('<think>\n\n</think>\n120');
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read this presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('120');
});

it('preserves external focus and the next draft when a grounded response completes', async () => {
  state.ready = true;
  state.readText = 'Budget is 120';
  state.toolPlan.mockResolvedValue({ tool: 'get_presentation_text', input: {}, readOnly: true });
  let finish!: (text: string) => void;
  state.readAnswer.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read this presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.readAnswer).toHaveBeenCalled());
  expect(input.disabled).toBe(false);
  expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentWaiting'));
  input.value = 'My next request';
  input.dispatchEvent(new Event('input'));
  const external = document.createElement('button');
  external.textContent = 'Document action';
  document.body.append(external);
  external.focus();
  finish('120');
  await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  expect(input.value).toBe('My next request');
  expect(document.activeElement).toBe(external);
});

it('keeps validation pending before routing completes and accepts the answer request exactly once', async () => {
  state.ready = true;
  state.semanticResponse = '{"task":"chat","language":"en"}';
  let finish!: () => void;
  state.semanticGate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Tell me a brief story';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  try {
    expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(0);
    expect(panel.querySelector('.agent-queue-text')?.textContent).toBe('Tell me a brief story');
    expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentRoutingRequest'));
    expect(input.value).toBe('');
  } finally {
    finish();
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
  }
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer');
});

it('does not show classification for a trusted staged task that skips the routing model', async () => {
  allowBrowserLocalWriting();
  state.ready = true;
  // Expose real routing capability so this exercises the staged-intent branch,
  // rather than passing because the fixture has no classification method.
  state.semanticResponse = '{"task":"rewrite","language":"en"}';
  state.editorReady = true;
  state.source = 'Original selected text';
  let finish!: (text: string) => void;
  state.writing.mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)));
  const activity = vi.spyOn(ChatView.prototype, 'setActivity');
  const panel = createPreparedPanel();
  try {
    panel.querySelector<HTMLButtonElement>('[data-task="polish"]')!.click();
    panel.querySelector<HTMLButtonElement>('.cui-send')!.click();
    await vi.waitFor(() => expect(state.writing).toHaveBeenCalledOnce());
    expect(state.routing).not.toHaveBeenCalled();
    expect(activity).not.toHaveBeenCalledWith('routing');
    expect(panel.querySelector('.cui-status')?.textContent).toBe(t('agentWaiting'));
    expect(panel.querySelector('.cui-elapsed')?.textContent).toBe(t('agentWaitElapsed', { seconds: 0 }));
  } finally {
    finish?.('Polished text');
    await vi.waitFor(() => expect(panel.querySelector('.cui-send-stop')).toBeNull());
    activity.mockRestore();
  }
});
