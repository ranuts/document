import { t } from '@ranuts/shared/i18n';
import { DEFAULT_LOOPBACK_ENDPOINT, createEndpointProvider } from '@ranuts/agent-core/llm/endpoint';
import { getEndpointKey } from '@ranuts/agent-core/llm/keys';
import { configuredEndpoint, isCloudEndpointKind, type EndpointSettings } from './endpoint-settings';
import type { EndpointConnection } from './endpoint-lifecycle';
import { displayError } from './presentation';

type ValueElement = HTMLElement & { value: string };

export interface PanelEndpointDeps {
  endpointConnection: EndpointConnection;
  endpointKind: HTMLElement;
  endpointBaseUrl: ValueElement;
  endpointModel: ValueElement;
  endpointKey: ValueElement;
  endpointConnect: HTMLElement;
  endpointStatus: HTMLElement;
  localWritingConsent: HTMLElement;
  writePreference: HTMLElement;
  note: HTMLElement;
  endpointKindValue: () => EndpointSettings['kind'];
  endpointKeySlot: (kind: EndpointSettings['kind']) => string;
  getEndpointSettings: () => EndpointSettings;
  isEnabled: () => boolean;
  onConfigured: () => void;
  invalidateRequestBindings: () => void;
  invalidatePlans: () => void;
  disposeEndpointController: () => void;
  rememberEndpoint: () => void;
  loadStoredKeyIntoForm: () => void;
  syncRuntimeStatus: () => void;
}

/** Own endpoint form synchronization, validation, connect/disconnect lifecycle, and change bindings. */
export function createPanelEndpointLifecycle(deps: PanelEndpointDeps) {
  const {
    endpointConnection,
    endpointKind,
    endpointBaseUrl,
    endpointModel,
    endpointKey,
    endpointConnect,
    endpointStatus,
    localWritingConsent,
    writePreference,
    note,
    endpointKindValue,
    endpointKeySlot,
    getEndpointSettings,
    isEnabled,
    onConfigured,
    invalidateRequestBindings,
    invalidatePlans,
    disposeEndpointController,
    rememberEndpoint,
    loadStoredKeyIntoForm,
    syncRuntimeStatus,
  } = deps;

  const syncEndpointForm = (status = ''): void => {
    const kind = endpointKindValue();
    const cloud = isCloudEndpointKind(kind);
    endpointBaseUrl.hidden = kind === 'anthropic' || kind === 'gemini';
    endpointKey.hidden = !cloud;
    endpointStatus.textContent = endpointConnection.current?.isReady()
      ? t(cloud ? 'agentEndpointConfigured' : 'agentEndpointConnected')
      : status;
    endpointConnect.textContent = endpointConnection.current ? t('agentEndpointDisconnect') : t('agentEndpointConnect');
    endpointConnect.hidden =
      navigator.onLine === false && cloud && !endpointConnection.current && !endpointConnection.pending;
    syncRuntimeStatus();
  };

  const disconnectEndpoint = (): void => {
    invalidateRequestBindings();
    disposeEndpointController();
    invalidatePlans();
    endpointConnection.disconnect();
    syncEndpointForm();
  };

  const connectEndpoint = async (): Promise<void> => {
    if (!isEnabled()) return;
    if (endpointConnection.current || endpointConnection.pending) {
      disconnectEndpoint();
      return;
    }
    const kind = endpointKindValue();
    if (!endpointModel.value.trim()) {
      endpointStatus.textContent = t('agentEndpointModelRequired');
      return;
    }
    if (kind === 'openai-compatible' && !endpointBaseUrl.value.trim()) {
      endpointStatus.textContent = t('agentEndpointUrlRequired');
      return;
    }
    if (isCloudEndpointKind(kind) && !endpointKey.value.trim()) {
      const slot = endpointKeySlot(kind);
      if (!slot || !getEndpointKey(slot)) {
        // A cloud endpoint without a key is not "failed", it is incomplete.
        endpointStatus.textContent = t('agentEndpointKeyRequired');
        return;
      }
    }
    invalidateRequestBindings();
    const attempt = endpointConnection.revision + 1;
    endpointStatus.textContent = t('agentEndpointConnecting');
    let failure = '';
    try {
      rememberEndpoint();
      const endpoint = configuredEndpoint(getEndpointSettings());
      if (!endpoint) throw new Error('Incomplete writing endpoint');
      const stored = isCloudEndpointKind(kind) ? getEndpointKey(endpointKeySlot(kind)) : undefined;
      const connected = await endpointConnection.connect(() =>
        createEndpointProvider(endpoint, endpointKey.value.trim() || stored),
      );
      if (!connected) return;
      onConfigured();
    } catch (error) {
      if (endpointConnection.revision > attempt + 1) return;
      disconnectEndpoint();
      const guidance = displayError(error);
      failure = guidance === t('agentRequestFailed') ? t('agentEndpointFailed') : guidance;
      note.textContent = failure;
    }
    syncEndpointForm(failure);
    syncRuntimeStatus();
  };

  endpointConnect.addEventListener('click', () => void connectEndpoint());
  // A field that defines the destination invalidates the connected provider.
  // Without this the panel would report the new destination while requests still
  // went to the old one -- including a different origin, and the old key.
  endpointBaseUrl.addEventListener('change', () => {
    // A different address is a different service, so the old secret does not
    // travel to the new origin with it.
    disconnectEndpoint();
    endpointKey.value = '';
    rememberEndpoint();
    syncEndpointForm();
  });
  for (const input of [endpointModel, endpointKey])
    input.addEventListener('change', () => {
      // Store what was typed first: disconnecting re-renders the form.
      rememberEndpoint();
      disconnectEndpoint();
    });
  // These two do not define where the text goes, so they keep the connection.
  for (const input of [localWritingConsent, writePreference])
    input.addEventListener('change', () => {
      invalidateRequestBindings();
      rememberEndpoint();
      syncEndpointForm();
    });
  endpointKind.addEventListener('change', () => {
    // A different kind is a different destination: never keep the old provider.
    disconnectEndpoint();
    endpointBaseUrl.value = endpointKindValue() === 'loopback' ? DEFAULT_LOOPBACK_ENDPOINT : '';
    loadStoredKeyIntoForm();
    rememberEndpoint();
    syncEndpointForm();
  });
  loadStoredKeyIntoForm();
  syncEndpointForm();

  return { syncEndpointForm, disconnectEndpoint, connectEndpoint };
}
