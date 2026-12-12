import {
  state,
  createPreparedPanel,
  activeSession,
  openSession,
  allowBrowserLocalWriting,
  createAgentPanel,
  setAgentPanelOpen,
  t,
  getEndpointKey,
  WllamaProvider,
  AgentChatController,
} from './helpers/agent-panel-loading-harness';
import { expect, it, vi } from 'vitest';

it('stays hidden without preparing a model even after the editor becomes idle', async () => {
  vi.useFakeTimers();
  state.ready = true;
  state.preload.mockResolvedValue(undefined);
  const panel = createAgentPanel({ background: true });
  expect(panel.querySelector('.agent-panel-chatonly')).toBeNull();
  expect(panel.classList.contains('agent-panel-hidden')).toBe(true);
  expect(document.querySelector('.agent-launcher')).toBeNull();
  await vi.advanceTimersByTimeAsync(1000);
  expect(state.preload).not.toHaveBeenCalled();
  state.editorReady = true;
  await vi.advanceTimersByTimeAsync(1500);
  expect(state.preload).not.toHaveBeenCalled();
  expect(panel.classList.contains('agent-panel-hidden')).toBe(true);
});

it('opening the default model leaves preparation to the user', async () => {
  state.preload.mockResolvedValue(undefined);
  const panel = createAgentPanel();
  await Promise.resolve();
  expect(state.preload).not.toHaveBeenCalled();
  panel.querySelector<HTMLElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
});

it('opens first-use assistant settings without preparing a model', async () => {
  const panel = createAgentPanel({ externalEntry: true });
  await vi.waitFor(() => expect(panel.dataset.view).toBe('settings'));
  expect(state.preload).not.toHaveBeenCalled();
});

it('opens chat for a remembered model even when its runtime is not loaded', () => {
  localStorage.setItem('agent-local-preset', 'Qwen3-4B-q4f16_1-MLC');
  const panel = createAgentPanel({ externalEntry: true });
  expect(panel.dataset.view).toBe('chat');
  expect(state.preload).not.toHaveBeenCalled();
});

it('opens chat for a previously downloaded default model in another editor', async () => {
  state.cached = true;
  state.editorKind = 'cell';
  const panel = createAgentPanel({ externalEntry: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(panel.dataset.view).toBe('chat');
  expect(state.preload).not.toHaveBeenCalled();
});

it('opens chat for a remembered CPU model without starting inference', () => {
  localStorage.setItem('agent-panel-provider', 'wllama');
  localStorage.setItem('agent-panel-gguf-url', 'https://models.example/cpu-model.gguf');
  const panel = createAgentPanel({ externalEntry: true });
  expect(panel.dataset.view).toBe('chat');
  expect(state.preload).not.toHaveBeenCalled();
});

it('opens chat for a configured service without connecting on its own', () => {
  localStorage.setItem(
    'agent-writing-endpoint',
    JSON.stringify({ version: 1, kind: 'loopback', baseUrl: 'http://localhost:11434', model: 'model' }),
  );
  const panel = createAgentPanel({ externalEntry: true });
  expect(panel.dataset.view).toBe('chat');
  expect(panel.querySelector('.agent-panel-endpoint-connect')?.textContent).toBe(t('agentEndpointConnect'));
});

it('keeps CPU-only setup free of WebGPU cache inspection until inventory is opened', async () => {
  localStorage.setItem('agent-panel-provider', 'wllama');
  const panel = createAgentPanel({ externalEntry: true });
  await vi.waitFor(() => expect(panel.dataset.view).toBe('settings'));
  expect(state.cacheChecks).not.toHaveBeenCalled();
  const inventory = panel.querySelector<HTMLDetailsElement>('.agent-model-cache')!;
  inventory.open = true;
  await vi.waitFor(() => expect(state.cacheChecks).toHaveBeenCalled());
  expect(state.preload).not.toHaveBeenCalled();
});

it('keeps a successfully prepared CPU model usable without inspecting WebGPU caches', async () => {
  localStorage.setItem('agent-panel-provider', 'wllama');
  localStorage.setItem('agent-panel-gguf-url', 'https://models.example/cpu-model.gguf');
  let ready = false;
  const preload = vi.spyOn(WllamaProvider.prototype, 'preload').mockImplementation(async () => {
    ready = true;
  });
  const isReady = vi.spyOn(WllamaProvider.prototype, 'isReady').mockImplementation(() => ready);
  try {
    const panel = createAgentPanel();
    const inventory = panel.querySelector<HTMLDetailsElement>('.agent-model-cache')!;
    expect(inventory.open).toBe(false);
    expect(state.cacheChecks).not.toHaveBeenCalled();
    panel.querySelector<HTMLElement>('.agent-panel-gguf-load')!.click();
    await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoaded')));
    expect(preload).toHaveBeenCalledOnce();
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Hello';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(panel.querySelector('.cui-send')?.hasAttribute('disabled')).toBe(false);
    expect(state.cacheChecks).not.toHaveBeenCalled();
    inventory.open = true;
    await vi.waitFor(() => expect(state.cacheChecks).toHaveBeenCalled());
  } finally {
    preload.mockRestore();
    isReady.mockRestore();
  }
});

it('ignores a native inventory toggle that settles after its panel is removed', async () => {
  localStorage.setItem('agent-panel-provider', 'wllama');
  const panel = createAgentPanel();
  const inventory = panel.querySelector<HTMLDetailsElement>('.agent-model-cache')!;
  const toggled = new Promise<void>((resolve) => inventory.addEventListener('toggle', () => resolve(), { once: true }));
  inventory.open = true;
  panel.remove();
  await toggled;
  expect(state.cacheChecks).not.toHaveBeenCalled();
});

it('does not inspect browser runtime caches for service setup until the local source is selected', async () => {
  localStorage.setItem(
    'agent-writing-endpoint',
    JSON.stringify({ version: 1, kind: 'openai-compatible', baseUrl: 'https://missing-key.example', model: 'model' }),
  );
  const panel = createAgentPanel({ externalEntry: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(panel.dataset.view).toBe('settings');
  expect(state.cacheChecks).not.toHaveBeenCalled();
  expect(state.preload).not.toHaveBeenCalled();
  const source = panel.querySelector<HTMLElement & { value: string }>('.agent-source-picker')!;
  source.value = 'local';
  source.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(state.cacheChecks).toHaveBeenCalled());
  expect(state.preload).not.toHaveBeenCalled();
});

it('keeps setup reachable for an incomplete cloud service', async () => {
  localStorage.setItem(
    'agent-writing-endpoint',
    JSON.stringify({ version: 1, kind: 'openai-compatible', baseUrl: 'https://missing-key.example', model: 'model' }),
  );
  const panel = createAgentPanel({ externalEntry: true });
  await vi.waitFor(() => expect(panel.dataset.view).toBe('settings'));
});

it('keeps setup reachable when the remembered preset is no longer supported', async () => {
  localStorage.setItem('agent-local-preset', 'Qwen3-1.7B-q4f16_1-MLC');
  const panel = createAgentPanel({ externalEntry: true });
  await vi.waitFor(() => expect(panel.dataset.view).toBe('settings'));
});

it('does not override an explicit view change while checking cached configuration', async () => {
  const panel = createAgentPanel({ externalEntry: true });
  panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.click();
  panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(panel.dataset.view).toBe('chat');
});

it.each(['starting', 'listening'])(
  'does not cancel %s dictation when the initial cache check finishes',
  async (phase) => {
    class Recognition {
      static current: Recognition;
      constructor() {
        Recognition.current = this;
      }
      onstart?: () => void;
      onresult?: (event: unknown) => void;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
    }
    vi.stubGlobal('SpeechRecognition', Recognition);
    try {
      const panel = createAgentPanel({ externalEntry: true });
      panel.querySelector<HTMLButtonElement>('.agent-speech-mic')!.click();
      if (phase === 'listening') Recognition.current.onstart?.();
      expect(panel.querySelector<HTMLElement>('.agent-speech')!.dataset.state).toBe(phase);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(panel.dataset.view).toBe('chat');
      expect(Recognition.current.abort).not.toHaveBeenCalled();
      Recognition.current.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'A dictated request' } }] });
      expect(panel.querySelector<HTMLTextAreaElement>('.cui-input')!.value).toBe('A dictated request');
      expect(state.preload).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it('does not hide an edited draft when the initial cache check finishes', async () => {
  const panel = createAgentPanel({ externalEntry: true });
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Keep this draft visible';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(panel.dataset.view).toBe('chat');
  expect(input.value).toBe('Keep this draft visible');
  expect(state.preload).not.toHaveBeenCalled();
});

it('reopens a configured assistant in chat after closing its settings', () => {
  localStorage.setItem('agent-local-preset', 'Qwen3-4B-q4f16_1-MLC');
  const panel = createAgentPanel({ externalEntry: true });
  panel.querySelector<HTMLButtonElement>('.agent-panel-settings-toggle')!.click();
  expect(panel.dataset.view).toBe('settings');
  setAgentPanelOpen(false);
  setAgentPanelOpen(true);
  expect(panel.dataset.view).toBe('chat');
});

it('remembers successful default-model preparation for the next opening', async () => {
  state.preload.mockImplementation(async () => {
    state.ready = true;
  });
  createPreparedPanel();
  await vi.waitFor(() => expect(localStorage.getItem('agent-local-preset')).toBe('Qwen3-4B-q4f16_1-MLC'));
});

it('keeps the AI rail entry accessible before the model loads and after a load fails', async () => {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  iframe.contentDocument!.body.innerHTML = '<div id="right-menu"><div class="tool-menu-btns"></div></div>';
  state.preload.mockRejectedValue(new Error('offline'));
  createAgentPanel({ background: true });
  await vi.waitFor(() => expect(iframe.contentDocument!.querySelector('.agent-sidebar-entry')).not.toBeNull());
  iframe.contentDocument!.querySelector<HTMLButtonElement>('.agent-sidebar-entry')!.click();
  expect(document.querySelector('.agent-panel')?.classList.contains('agent-panel-hidden')).toBe(false);
  document.querySelector<HTMLElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
  expect(iframe.contentDocument!.querySelector('.agent-sidebar-entry')).not.toBeNull();
});

it('creates a fresh conversation without disposing or reloading the local model', async () => {
  state.ready = true;
  state.preload.mockResolvedValue(undefined);
  const panel = createPreparedPanel();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(1));
  const original = activeSession();
  (panel.querySelector('.agent-panel-clear') as HTMLElement).click();
  expect(state.dispose).not.toHaveBeenCalled();
  expect(state.conversations!.list()).toHaveLength(2);
  expect(activeSession()).not.toBe(original);
  expect(state.conversations!.history().load()).toEqual([]);
  expect(state.preload).toHaveBeenCalledTimes(1);
});

it('keeps a cleared conversation empty when a pending proposal fails later', async () => {
  state.ready = true;
  let fail!: (error: Error) => void;
  state.toolPlan.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const panel = createPreparedPanel();
  const editTask = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  editTask.value = 'tools';
  editTask.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Insert a greeting';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(state.toolPlan).toHaveBeenCalled();
  (panel.querySelector('.agent-panel-clear') as HTMLElement).click();
  fail(new Error('Late failure'));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelectorAll('.cui-msg')).toHaveLength(0);
});

it('chooses a preset without retaining a previous custom model override', () => {
  const keys = ['agent-local-model-id', 'agent-local-model-url', 'agent-local-model-lib', 'agent-local-preset'];
  const before = keys.map((key) => localStorage.getItem(key));
  try {
    localStorage.setItem(keys[0], 'Qwen3-4B-q4f16_1-MLC');
    localStorage.setItem(keys[1], '/models/custom');
    localStorage.setItem(keys[2], '/models/custom.wasm');
    const panel = createPreparedPanel();
    const preset = panel.querySelector('.agent-panel-model') as HTMLElement & { value: string };
    preset.value = 'Qwen3-4B-q4f16_1-MLC';
    preset.dispatchEvent(new Event('change'));
    for (const key of keys.slice(0, 3)) {
      expect(localStorage.getItem(key)).toBe('');
    }
    expect(localStorage.getItem(keys[3])).toBe(preset.value);
    const reopened = createPreparedPanel();
    expect((reopened.querySelector('.agent-panel-model') as HTMLElement & { value: string }).value).toBe(preset.value);
  } finally {
    keys.forEach((key, index) =>
      before[index] === null ? localStorage.removeItem(key) : localStorage.setItem(key, before[index]!),
    );
  }
});

it('explains invalid model addresses without suggesting another download', async () => {
  const error = new Error('Model artifacts require HTTP or HTTPS');
  error.name = 'ModelSourceError';
  state.preload.mockRejectedValue(error);
  const panel = createPreparedPanel();
  await Promise.resolve();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  const message = t('agentModelSourceInvalid');
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(message));
  expect(panel.querySelector('.cui-msg-error')?.textContent).toContain(message);
  expect(panel.querySelector('.agent-panel-load')?.hasAttribute('disabled')).toBe(false);
});

it('replaces stale progress with an actionable loading failure and enables retry', async () => {
  state.preload.mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError'));
  const panel = createPreparedPanel();
  await Promise.resolve();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  await vi.waitFor(() => expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentModelLoadFailed')));
  expect(panel.querySelector('.agent-panel-load')?.hasAttribute('disabled')).toBe(false);
  expect(panel.querySelector('.cui-msg-error')?.textContent).toContain(t('agentModelQuota'));
});

it('offers cancellation for WebLLM loading and rejects old progress and late completion', async () => {
  let finish!: () => void;
  state.preload.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const panel = createPreparedPanel();
  await Promise.resolve();
  (panel.querySelector('.agent-panel-load') as HTMLElement).click();
  const cancel = panel.querySelector<HTMLElement>('.agent-panel-load-stop');
  expect(cancel).not.toBeNull();
  expect(cancel!.hidden).toBe(false);
  expect(cancel!.closest('.agent-panel-settings')).toBeNull();
  const progress = panel.querySelector<HTMLProgressElement>('.agent-model-progress')!;
  expect(progress).not.toBeNull();
  expect(progress.hidden).toBe(false);
  expect(progress.hasAttribute('value')).toBe(false);
  state.progress[0]({ text: 'Loading weights', progress: 0.42 });
  expect(progress.value).toBe(0.42);
  expect(panel.querySelector('.agent-model-status')?.textContent).toContain('42%');
  for (const fraction of [NaN, Infinity, -1, 2]) {
    state.progress[0]({ text: 'Unknown progress', progress: fraction });
    expect(progress.hasAttribute('value')).toBe(false);
  }
  cancel!.click();
  state.progress[0]({ text: 'Old progress 97%' });
  finish();
  await Promise.resolve();
  expect(panel.querySelector('.agent-panel-note')?.textContent).toBe(t('agentStopped'));
  expect(progress.hidden).toBe(true);
  expect(document.activeElement).toBe(panel.querySelector('.cui-input'));
  expect(state.dispose).toHaveBeenCalled();
  expect(panel.querySelector('.agent-panel-load')?.hasAttribute('disabled')).toBe(false);
});

it('keeps loading feedback beside the chosen model across settings and chat', async () => {
  state.preload.mockReturnValue(new Promise<void>(() => {}));
  const panel = createPreparedPanel();
  await Promise.resolve();
  const load = panel.querySelector<HTMLElement>('.agent-panel-load')!;
  load.click();
  const stop = panel.querySelector<HTMLElement>('.agent-panel-load-stop')!;
  expect(stop.getAttribute('type')).toBe('text');
  const toggle = panel.querySelector<HTMLElement>('.agent-panel-settings-toggle')!;
  toggle.click();
  expect(panel.querySelector('.agent-device-section .agent-runtime-row')).not.toBeNull();
  expect(load.hidden).toBe(true);
  expect(panel.querySelector('.agent-model-cache .agent-runtime-row')).toBeNull();
  toggle.click();
  expect(stop.closest('.agent-panel-settings')).toBeNull();
  expect(stop.hidden).toBe(false);
  stop.click();
  expect(load.hidden).toBe(false);
  expect(panel.querySelector('.agent-runtime-row')?.hasAttribute('hidden')).toBe(true);
});

it('preserves keyboard focus when loading replaces its action with Stop', () => {
  state.preload.mockReturnValue(new Promise<void>(() => {}));
  const panel = createAgentPanel();
  document.body.append(panel);
  panel.querySelector<HTMLElement>('.agent-panel-settings-toggle')!.click();
  const load = panel.querySelector<HTMLElement>('.agent-panel-load')!;
  // jsdom has no ranui inner button; emulate the host's focused control.
  load.tabIndex = -1;
  load.focus();
  load.click();
  const stop = panel.querySelector<HTMLElement>('.agent-panel-load-stop')!;
  expect(document.activeElement).toBe(stop);
  stop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }));
  expect(document.activeElement).toBe(load);
});

it('requires selection before starting a writing task', async () => {
  state.ready = true;
  allowBrowserLocalWriting();
  const panel = createPreparedPanel();
  const task = panel.querySelector('.agent-writing-task') as HTMLElement & { value: string };
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Please polish';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.writing).not.toHaveBeenCalled();
  expect(state.generate).not.toHaveBeenCalled();
  expect(panel.querySelector('.cui-msg-status')?.textContent).toContain(t('agentSelectText'));
});

it('refuses browser-local writing until a service is connected or consent is given', async () => {
  // The narrowing this change delivers: a document write is no longer silently
  // routed to a browser-local engine that never passed quality acceptance.
  state.ready = true;
  state.editorReady = true;
  state.source = 'Budget 1250 EUR';
  const panel = createAgentPanel();
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Polish this';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-readiness')?.textContent).toBeTruthy());
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.writing).not.toHaveBeenCalled();
  expect(state.apply).not.toHaveBeenCalled();
  expect(panel.querySelector('.agent-readiness')?.textContent).toContain(t('agentWritingNeedsLocalService'));
});

it('explains a blocked writing route without requiring an unrelated model download', async () => {
  // The narrowing this change delivers: a document write is no longer silently
  // routed to a browser-local engine that never passed quality acceptance.
  state.ready = false;
  state.cached = false;
  state.cacheChecks.mockClear();
  state.editorKind = 'word';
  state.deleteCache.mockReset().mockResolvedValue(undefined);
  localStorage.setItem('agent-panel-provider', 'wllama');
  state.editorReady = true;
  state.source = 'Budget 1250 EUR';
  const panel = createAgentPanel();
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Polish this';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-readiness')?.textContent).toBeTruthy());
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.writing).not.toHaveBeenCalled();
  expect(state.apply).not.toHaveBeenCalled();
  expect(panel.querySelector('.agent-readiness')?.textContent).toContain(t('agentWritingNeedsLocalService'));
});

it('persists the writing destination, model and browser-local writing consent', () => {
  const panel = createPreparedPanel();
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const consent = panel.querySelector<HTMLInputElement>('.agent-panel-local-writing')!;
  url.value = 'http://127.0.0.1:11434/';
  url.dispatchEvent(new Event('change'));
  model.value = '  qwen3:8b  ';
  model.dispatchEvent(new Event('change'));
  consent.checked = true;
  consent.dispatchEvent(new Event('change'));
  expect(JSON.parse(localStorage.getItem('agent-writing-endpoint')!)).toEqual({
    version: 1,
    kind: 'loopback',
    baseUrl: 'http://127.0.0.1:11434/',
    model: 'qwen3:8b',
    preference: 'device-first',
    localWritingConsent: true,
  });
});

it('never persists a plain-http remote endpoint, which would leak the key and the text', () => {
  const panel = createPreparedPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  url.value = 'http://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  expect(localStorage.getItem('agent-writing-endpoint')).toBeNull();
});

it('shows where the writing will actually go, and says when it leaves the device', () => {
  const panel = createPreparedPanel();
  const destination = panel.querySelector('.agent-panel-write-destination')!;
  expect(destination.textContent).toContain(t('agentWriteNeedsDestination'));
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  return vi.waitFor(() => {
    expect(destination.textContent).toContain(t('agentWriteDestinationRemote'));
    expect(panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!.value).toBe('gpt-4o-mini');
  });
});

it('says a cloud destination cannot work offline instead of failing vaguely', async () => {
  // Offline, the only workable destinations are on this device. The route drops
  // the cloud endpoint, so the user is told why rather than getting a network error.
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  state.ready = true;
  state.editorReady = true;
  state.source = 'Original';
  const panel = createAgentPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-panel-write-destination')?.textContent).toContain(
      t('agentWriteDestinationOfflineUnavailable'),
    ),
  );
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Polish this';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.agent-readiness')?.textContent).toBeTruthy());
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.writing).not.toHaveBeenCalled();
  expect(panel.querySelector('.agent-readiness')?.textContent).toContain(t('agentWritingOfflineNeedsDevice'));
});

it('disconnects the endpoint when a field that defines the destination changes', async () => {
  // Otherwise the panel would report the new destination while requests still
  // went to the old one -- a different origin, with the old key.
  const panel = createPreparedPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
  connect.click();
  await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
  // Editing the address must drop the connection rather than leave it stale.
  url.value = 'https://other.example.com/v1';
  url.dispatchEvent(new Event('change'));
  expect(connect.textContent).toBe(t('agentEndpointConnect'));
  expect(panel.querySelector('.agent-panel-endpoint-status')?.textContent).toBe('');
  // The new address is a different service: the key did not travel with it, so
  // reconnecting needs a key for that origin.
  key.value = 'sk-second';
  key.dispatchEvent(new Event('change'));
  connect.click();
  await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
  // A preference or consent change defines no destination, so it keeps the link.
  const preference = panel.querySelector<HTMLSelectElement>('.agent-write-preference')!;
  preference.value = 'remote-first';
  preference.dispatchEvent(new Event('change'));
  expect(connect.textContent).toBe(t('agentEndpointDisconnect'));
});

it('removes a stored endpoint key when the field is cleared, instead of keeping it forever', () => {
  const panel = createPreparedPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  expect(getEndpointKey('https://api.example.com/v1')).toBe('sk-test');
  key.value = '';
  key.dispatchEvent(new Event('change'));
  expect(getEndpointKey('https://api.example.com/v1')).toBeUndefined();
});

it('asks for the API key instead of reporting a generic failure', async () => {
  const panel = createPreparedPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-panel-endpoint-status')?.textContent).toBe(t('agentEndpointKeyRequired')),
  );
});

it('says the configured cloud endpoint is unavailable offline rather than "not configured"', async () => {
  const panel = createPreparedPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-panel-write-destination')?.textContent).toContain(
      t('agentWriteDestinationRemote'),
    ),
  );
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  window.dispatchEvent(new Event('offline'));
  const destination = panel.querySelector('.agent-panel-write-destination')!;
  expect(destination.textContent).toContain(t('agentWriteDestinationOfflineUnavailable'));
  expect(destination.textContent).not.toContain(t('agentWriteNeedsDestination'));
});

it('asks for the model to be loaded when consent is on but no model is ready', async () => {
  allowBrowserLocalWriting();
  state.editorReady = true;
  state.source = 'Original';
  const panel = createPreparedPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  // The panel auto-loads on open; canSend is false while that is in flight, so a
  // keypress sent before it settles would be swallowed rather than tested.
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  input.value = 'Polish this';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  // It asks for the model rather than telling the user to enable the switch they
  // already enabled, and it does not pretend to have run anything.
  expect(state.writing).not.toHaveBeenCalled();
  expect(input.value).toBe('Polish this');
  expect(panel.querySelector('.agent-readiness [role="status"]')?.textContent).toBe(t('agentPrepareRequired'));
  expect(panel.querySelector('.cui-send')?.textContent).toBe(t('agentLoadModel'));
});

it('serves a writing request through a connected endpoint with no local model loaded', async () => {
  // Regression: the first-download gate used to fire for every submit, so a user
  // with a cloud endpoint and no browser model got asked to download a model and
  // the request never went anywhere.
  state.editorReady = true;
  state.source = 'Original selected text';
  state.writing.mockResolvedValue('Rewritten body');
  const panel = createAgentPanel();
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  const connect = panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!;
  connect.click();
  await vi.waitFor(() => expect(connect.textContent).toBe(t('agentEndpointDisconnect')));
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  input.value = 'Polish this';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.writing).toHaveBeenCalled());
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.apply).not.toHaveBeenCalled();
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
  // And it was not diverted into the model-download prompt.
  expect(panel.textContent).not.toContain(t('agentModelFirstDownload'));
});

it('uses the connected endpoint to plan an open-ended operation', async () => {
  // The endpoint serves the writing tasks; it does not choose document operations.
  // An open-ended request therefore still needs the browser-local model, and must
  // not slip past the model gate just because some endpoint answers.
  const panel = createAgentPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  input.value = 'Create another slide using this layout';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.toolPlan).toHaveBeenCalled());
});

it('rejects a changed editor target while semantic routing is pending', async () => {
  // The endpoint serves the writing tasks; it does not choose document operations.
  // An open-ended request therefore still needs the browser-local model, and must
  // not slip past the model gate just because some endpoint answers.
  let resolveRouting!: (value: { task: string; language: string }) => void;
  state.routing.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveRouting = resolve;
      }),
  );
  const panel = createAgentPanel();
  const kind = panel.querySelector<HTMLSelectElement>('.agent-endpoint-kind')!;
  kind.value = 'openai-compatible';
  kind.dispatchEvent(new Event('change'));
  const url = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-url')!;
  const model = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-model')!;
  const key = panel.querySelector<HTMLInputElement>('.agent-panel-endpoint-key')!;
  url.value = 'https://api.example.com/v1';
  url.dispatchEvent(new Event('change'));
  model.value = 'gpt-4o-mini';
  model.dispatchEvent(new Event('change'));
  key.value = 'sk-test';
  key.dispatchEvent(new Event('change'));
  panel.querySelector<HTMLButtonElement>('.agent-panel-endpoint-connect')!.click();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  input.value = 'Create another slide using this layout';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(state.routing).toHaveBeenCalled());
  state.targetCurrent = false;
  resolveRouting({ task: 'tools', language: 'en' });
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.toolPlan).not.toHaveBeenCalled();
  expect(state.apply).not.toHaveBeenCalled();
  expect(panel.textContent).toContain(t('agentPlanExpired'));
});

it('routes translation with the captured source and explicit language', async () => {
  state.ready = true;
  state.editorReady = true;
  state.source = 'Budget 1250 EUR';
  state.writing.mockResolvedValue('预算 1250 EUR');
  allowBrowserLocalWriting();
  const panel = createPreparedPanel();
  const task = panel.querySelector('.agent-writing-task') as HTMLElement & { value: string };
  task.value = 'translate';
  task.dispatchEvent(new Event('change'));
  const language = panel.querySelector('.agent-writing-language') as HTMLElement & { value: string };
  language.value = 'zh-CN';
  language.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Translate into Chinese, preserve numbers';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.writing.mock.calls[0][1]).toEqual({
    task: 'translate',
    text: 'Budget 1250 EUR',
    targetLanguage: 'zh-CN',
    instruction: 'Translate into Chinese, preserve numbers',
  });
  expect(state.generate).not.toHaveBeenCalled();
  expect(state.apply).not.toHaveBeenCalled();
  expect(panel.querySelector('.agent-plan-content')?.textContent).toBe('预算 1250 EUR');
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  await vi.waitFor(() => expect(state.apply).toHaveBeenCalledOnce());
});

it('records a writing request and verified outcome without copying selected document content into history', async () => {
  const record = vi.spyOn(AgentChatController.prototype, 'recordExternalMessages');
  try {
    state.ready = true;
    state.editorReady = true;
    state.source = 'Private selected source';
    state.writing.mockResolvedValue('Private rewritten body');
    allowBrowserLocalWriting();
    const panel = createPreparedPanel();
    const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    task.value = 'rewrite';
    task.dispatchEvent(new Event('change'));
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Rewrite it more clearly';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() =>
      expect(panel.querySelector('.agent-plan-content')?.textContent).toBe('Private rewritten body'),
    );
    panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
    await vi.waitFor(() => expect(state.apply).toHaveBeenCalled());
    await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
    expect(record.mock.calls.flatMap(([messages]) => messages)).toEqual([
      { role: 'user', content: 'Rewrite it more clearly' },
      { role: 'assistant', content: 'Private rewritten body', copyOnly: true },
      { role: 'assistant', content: t('agentPlanReady'), hostGuidance: 'tool' },
      { role: 'assistant', content: t('agentPlanVerified'), hostGuidance: 'tool' },
    ]);
    const sessions = activeSession;
    const originalSession = sessions();
    panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
    expect(panel.querySelector('.cui-messages')?.textContent ?? '').not.toContain('Rewrite it more clearly');
    openSession(panel, originalSession);
    expect(panel.textContent).toContain('Rewrite it more clearly');
    expect(panel.textContent).toContain('Private rewritten body');
    expect(panel.querySelector('.agent-plan-apply')).toBeNull();
    expect(panel.querySelector('.cui-apply')).toBeNull();
    expect(panel.querySelector('.cui-copy')).not.toBeNull();
    expect(panel.textContent).toContain(t('agentPlanVerified'));
    expect(panel.querySelector('.cui-msg-error')).toBeNull();
  } finally {
    record.mockRestore();
  }
});

it('records a failed writing request as an error and never reports document success', async () => {
  const record = vi.spyOn(AgentChatController.prototype, 'recordExternalMessages');
  try {
    state.ready = true;
    state.editorReady = true;
    state.source = 'Original';
    state.writing.mockRejectedValue(new Error('No rewrite was proposed'));
    allowBrowserLocalWriting();
    const panel = createPreparedPanel();
    const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    task.value = 'rewrite';
    task.dispatchEvent(new Event('change'));
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Rewrite using formal wording';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
    const messages = record.mock.calls.flatMap(([items]) => items);
    expect(messages).toEqual([
      { role: 'user', content: 'Rewrite using formal wording' },
      { role: 'assistant', content: t('agentWritingUnchanged'), hostGuidance: 'error' },
    ]);
    expect(state.apply).not.toHaveBeenCalled();
  } finally {
    record.mockRestore();
  }
});

it.each(['resolve', 'reject'] as const)(
  'keeps a late writing %s in its original conversation after switching',
  async (settlement) => {
    state.ready = true;
    state.editorReady = true;
    state.source = 'Original selection';
    let resolve!: (body: string) => void;
    let reject!: (error: Error) => void;
    state.writing.mockImplementation(
      () =>
        new Promise<string>((yes, no) => {
          resolve = yes;
          reject = no;
        }),
    );
    allowBrowserLocalWriting();
    const panel = createPreparedPanel();
    const sessions = activeSession;
    const originalSession = sessions();
    const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
    task.value = 'rewrite';
    task.dispatchEvent(new Event('change'));
    const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
    input.value = 'Rewrite this old request';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(state.writing).toHaveBeenCalledOnce());
    const signal = state.writing.mock.calls[0][2] as AbortSignal;
    panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
    expect(signal.aborted).toBe(true);
    if (settlement === 'resolve') resolve('Late rewritten content');
    else reject(new Error('No rewrite was proposed'));
    await new Promise((done) => setTimeout(done, 0));
    expect(state.apply).not.toHaveBeenCalled();
    expect(panel.querySelector('.cui-messages')?.textContent).not.toContain('Rewrite this old request');
    expect(panel.querySelector('.cui-msg-error')).toBeNull();
    expect(input.disabled).toBe(false);
    openSession(panel, originalSession);
    expect(panel.textContent).toContain('Rewrite this old request');
    expect(panel.querySelector(settlement === 'resolve' ? '.cui-msg-status' : '.cui-msg-error')?.textContent).toContain(
      t(settlement === 'resolve' ? 'agentStopped' : 'agentWritingUnchanged'),
    );
    expect(panel.textContent).not.toContain('Late rewritten content');
  },
);

it.each(['rewrite', 'tools'])('retains a late %s failure when returning before it settles', async (mode) => {
  state.ready = true;
  state.editorReady = true;
  state.source = 'Original selection';
  let reject!: (error: Error) => void;
  const pending = new Promise<string>((_resolve, no) => {
    reject = no;
  });
  if (mode === 'rewrite') state.writing.mockReturnValue(pending);
  else state.toolPlan.mockReturnValue(pending);
  allowBrowserLocalWriting();
  const panel = createPreparedPanel();
  // A pre-existing conversation remains selectable while the new operation is pending.
  state.conversations!.history().save([{ role: 'user', content: 'Earlier request' }]);
  const sessions = activeSession;
  const original = sessions();
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = mode;
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = mode === 'rewrite' ? 'Rewrite pending original request' : 'Create a slide from this request';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(mode === 'rewrite' ? state.writing : state.toolPlan).toHaveBeenCalledOnce());
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  openSession(panel, original);
  task.value = 'chat';
  task.dispatchEvent(new Event('change'));
  input.value = 'Subsequent message';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  reject(new Error('agentToolNotChosen'));
  await new Promise((done) => setTimeout(done, 0));
  input.value = 'After settlement';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  openSession(panel, original);
  expect(panel.querySelector('.cui-messages')?.textContent).toContain(
    mode === 'rewrite' ? 'Rewrite pending original request' : 'Create a slide from this request',
  );
  expect(panel.querySelector('.cui-msg-error')?.textContent).toContain(t('agentToolNotChosen'));
  expect(panel.querySelector('.cui-messages')?.textContent).toContain('Subsequent message');
  expect(state.apply).not.toHaveBeenCalled();
});

it('restores a failed document operation with its error in the original conversation', async () => {
  state.ready = true;
  state.toolPlan.mockRejectedValue(new Error('agentToolNotChosen'));
  const panel = createPreparedPanel();
  const sessions = activeSession;
  const original = sessions();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read cell A1';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  openSession(panel, original);
  expect(panel.querySelector('.cui-messages')?.textContent).toContain('Read cell A1');
  expect(panel.querySelector('.cui-msg-error')?.textContent).toContain(t('agentToolNotChosen'));
  expect(state.apply).not.toHaveBeenCalled();
});

it('shows a clear result when the current document has no readable text', async () => {
  state.ready = true;
  state.readText = '';
  state.toolPlan.mockResolvedValue({ tool: 'get_presentation_text', input: {}, readOnly: true });
  const panel = createPreparedPanel();
  const mode = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  mode.value = 'tools';
  mode.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Read this presentation';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(panel.querySelector('.cui-activity')?.textContent).toContain('No readable text was found.');
  const sessions = activeSession;
  const original = sessions();
  panel.querySelector<HTMLButtonElement>('.agent-panel-clear')!.click();
  openSession(panel, original);
  expect(panel.querySelector('.cui-activity')?.textContent).toContain('No readable text was found.');
  expect(panel.querySelector('.cui-msg-error')).toBeNull();
});

it('executes successive explicit writing requests only after separate confirmations', async () => {
  state.ready = true;
  state.editorReady = true;
  state.source = 'Original';
  state.writing.mockResolvedValueOnce('First proposal').mockResolvedValueOnce('Second proposal');
  allowBrowserLocalWriting();
  const panel = createPreparedPanel();
  const task = panel.querySelector<HTMLSelectElement>('.agent-writing-task')!;
  task.value = 'rewrite';
  task.dispatchEvent(new Event('change'));
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Rewrite first';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  panel.querySelector<HTMLElement>('.agent-plan-apply')!.click();
  await Promise.resolve();

  input.value = 'Rewrite second';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  panel.querySelectorAll<HTMLElement>('.agent-plan-apply')[1]!.click();
  await Promise.resolve();
  expect(panel.textContent).toContain('First proposal');
  expect(panel.textContent).toContain('Second proposal');
  expect(panel.querySelector('.agent-plan-preview')).not.toBeNull();
  expect(state.apply).toHaveBeenCalledTimes(2);
  expect(panel.querySelectorAll('.agent-plan-preview[data-state=verified]')).toHaveLength(2);
  expect(panel.querySelectorAll('.cui-activity')).toHaveLength(0);
  expect(panel.querySelector('details.cui-activity')).toBeNull();
  input.value = '你好';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(panel.querySelector('.cui-msg-agent .cui-bubble')?.textContent).toBe('answer'));
  expect(panel.querySelector('.cui-msg-error')).toBeNull();
  expect(state.apply).toHaveBeenCalledTimes(2);
});

it('retains the actual CPU fallback and model identity after loading finishes', async () => {
  state.ready = true;
  state.preload.mockImplementation(async () => state.backend?.('wllama'));
  const panel = createPreparedPanel();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-model-status')?.textContent).toContain(t('agentUseDevice')),
  );
  expect(panel.querySelector('.agent-model-status')?.textContent).toBe(t('agentUseDevice'));
  expect(panel.querySelector<HTMLElement>('.agent-model-status')?.title).toBe('Qwen_Qwen3-0.6B-Q4_K_M.gguf');
  window.dispatchEvent(new Event('languagechange'));
  expect(panel.querySelector('.agent-model-status')?.textContent).toContain(t('agentUseDevice'));
  window.dispatchEvent(new Event('pagehide'));
  expect(panel.querySelector('.agent-model-status')?.textContent).toBe('');
});

it('requires explicit preparation after Stop without replaying the request', async () => {
  state.ready = true;
  state.stalled = true;
  let restore!: () => void;
  state.preload.mockResolvedValueOnce(undefined).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        restore = () => {
          state.ready = true;
          resolve();
        };
      }),
  );
  const panel = createPreparedPanel();
  document.body.append(panel);
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledOnce());
  const input = panel.querySelector<HTMLTextAreaElement>('.cui-input')!;
  input.value = 'Hello';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).not.toBeNull());
  panel.querySelector<HTMLButtonElement>('.cui-send-stop')!.click();
  await vi.waitFor(() => expect(input.closest('.cui-root')!.querySelector('.cui-send-stop')).toBeNull());
  expect(state.preload).toHaveBeenCalledOnce();
  panel.querySelector<HTMLElement>('.agent-panel-load')!.click();
  await vi.waitFor(() => expect(state.preload).toHaveBeenCalledTimes(2));
  expect(input.disabled).toBe(false);
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  expect(panel.querySelector('.agent-model-status')?.textContent).toContain(t('agentPreparing'));
  input.value = 'Next question';
  input.dispatchEvent(new Event('input'));
  expect(panel.querySelector<HTMLButtonElement>('.cui-send')!.disabled).toBe(true);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(input.value).toBe('Next question');
  input.value = '写到当前的文档上';
  input.dispatchEvent(new Event('input'));
  expect(panel.querySelector<HTMLButtonElement>('.cui-send')!.disabled).toBe(false);
  input.value = 'Next question';
  input.dispatchEvent(new Event('input'));
  expect(panel.querySelector('.agent-panel-settings-toggle')?.getAttribute('aria-expanded')).toBe('false');
  restore();
  await vi.waitFor(() =>
    expect(panel.querySelector('.agent-panel-note')?.textContent).toContain(t('agentModelLoaded')),
  );
  expect(panel.querySelectorAll('.cui-msg-user')).toHaveLength(1);
  expect(input.value).toBe('Next question');
  expect(panel.querySelector<HTMLButtonElement>('.cui-send')!.disabled).toBe(false);
});
