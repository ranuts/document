import { t } from '@ranuts/shared/i18n';
import type { WritingRoute } from '@ranuts/agent-core/llm/writing-route';
import type { WritingEndpointKind } from '@ranuts/agent-core/llm/endpoint';
import { configuredEndpoint, isCloudEndpointKind, type EndpointSettings } from './endpoint-settings';

export interface WriteDestinationStatusContext {
  writeDestination: HTMLElement;
  writingMode: string;
  useEndpointForChat: boolean;
  localReady: boolean;
  endpointReady: boolean;
  endpointSettings: EndpointSettings;
  resolveRoute(): WritingRoute;
}

export function syncWriteDestinationBanner(ctx: WriteDestinationStatusContext): void {
  const { writeDestination } = ctx;
  writeDestination.hidden = false;
  if (ctx.writingMode === 'chat' || ctx.writingMode === 'tools') {
    const endpoint = ctx.useEndpointForChat;
    const ready = endpoint || ctx.localReady;
    const where =
      endpoint && ctx.endpointSettings.kind !== 'loopback'
        ? 'agentWriteDestinationRemote'
        : 'agentWriteDestinationDevice';
    const unavailable = ctx.endpointReady && ctx.endpointSettings.kind !== 'loopback' && navigator.onLine === false;
    writeDestination.hidden = !ready && !unavailable;
    writeDestination.textContent = `${t('agentWriteDestinationTitle')}: ${t(ready ? where : unavailable ? 'agentWriteDestinationOfflineUnavailable' : 'agentWriteNeedsDestination')}`;
    return;
  }
  let route: WritingRoute | null = null;
  try {
    route = ctx.resolveRoute();
  } catch {
    route = null;
  }
  const title = t('agentWriteDestinationTitle');
  const offlineNote = navigator.onLine === false ? ` · ${t('agentEndpointOfflineHint')}` : '';
  if (!route || route.kind === 'blocked') {
    // "not configured" would be false when a cloud endpoint is configured but
    // cannot be used right now; say what is actually configured.
    const configured = ctx.endpointReady ? configuredEndpoint(ctx.endpointSettings) : null;
    writeDestination.hidden = !configured;
    if (configured && configured.kind !== 'loopback')
      writeDestination.textContent = `${title}: ${t('agentWriteDestinationOfflineUnavailable')} · ${configured.model}`;
    else writeDestination.textContent = `${title}: ${t('agentWriteNeedsDestination')}${offlineNote}`;
    return;
  }
  const where = route.dataPath === 'device' ? t('agentWriteDestinationDevice') : t('agentWriteDestinationRemote');
  writeDestination.textContent = `${title}: ${where}${offlineNote}`;
}

export interface PanelRuntimeStatusContext {
  panel: HTMLElement;
  settings: HTMLElement;
  loadBtn: HTMLElement;
  ggufLoad: HTMLElement;
  ggufFiles: HTMLInputElement;
  endpointStatus: HTMLElement;
  readiness: HTMLElement;
  readinessText: HTMLElement;
  prepareAction: HTMLElement;
  loadingStatus: HTMLElement;
  runtimeRow: HTMLElement;
  note: HTMLElement;
  loadProgress: HTMLProgressElement;
  enabled: boolean;
  cacheBusy: boolean;
  modelLoading: boolean;
  loadingFraction: number | undefined;
  runtimeCleanup: boolean;
  runtimeCleanupFailed: boolean;
  endpointPending: boolean;
  hasConfiguration: boolean;
  cachedLocalModel: boolean;
  currentProvider: 'webllm' | 'wllama';
  selectedSource: string;
  localReady: boolean;
  useEndpointForChat: boolean;
  endpointSettings: EndpointSettings;
  inputText: string;
  pendingWritingText: string;
  needsWritingSetup(text: string): boolean;
  resolveRoute(): WritingRoute;
  hasEndpointKey(kind: WritingEndpointKind): boolean;
  syncOfflineSettings(): void;
  refreshSendAvailability(): void;
  syncWriteDestination(): void;
}

export function syncPanelRuntimeStatus(ctx: PanelRuntimeStatusContext): void {
  ctx.syncOfflineSettings();
  const offline = navigator.onLine === false;
  const availableLocalCache = ctx.currentProvider === 'webllm' && ctx.cachedLocalModel;
  const localReady = ctx.localReady;
  const release = ctx.settings.querySelector<HTMLElement>('.agent-release-memory');
  if (release) release.hidden = !localReady;
  for (const button of [ctx.loadBtn, ctx.ggufLoad]) {
    button.textContent = t(ctx.modelLoading ? 'agentPreparing' : localReady ? 'agentModelInUse' : 'agentLoadModel');
    button.toggleAttribute('disabled', ctx.modelLoading || localReady || !ctx.enabled || ctx.cacheBusy);
    button.hidden =
      ctx.modelLoading ||
      (offline &&
        (button === ctx.loadBtn ? !availableLocalCache || localReady : !ctx.ggufFiles.files?.length || localReady));
  }
  const ready = localReady || ctx.useEndpointForChat;
  let reason = ready ? '' : t('agentPrepareRequired');
  if (!ctx.enabled) reason = t('agentOffNote');
  else if (ctx.runtimeCleanupFailed) reason = t('agentModelCleanupFailed');
  else if (ctx.runtimeCleanup) reason = t('agentModelReleasing');
  else if (ctx.cacheBusy) reason = t('agentCacheBusy');
  else if (ctx.endpointPending) reason = t('agentEndpointConnecting');
  else if (ctx.modelLoading) reason = t('agentPreparing');
  else if (!ready && offline) reason = t('agentOfflineFeaturesHint');
  else if (!ready && ctx.selectedSource === 'service' && ctx.endpointStatus.textContent)
    reason = ctx.endpointStatus.textContent;
  let writingBlocked = false;
  if (ctx.needsWritingSetup(ctx.inputText || ctx.pendingWritingText)) {
    try {
      const route = ctx.resolveRoute();
      if (route.kind === 'blocked') {
        writingBlocked = true;
        reason = t(
          route.reason === 'offline-needs-device-destination'
            ? 'agentWritingOfflineNeedsDevice'
            : 'agentWritingNeedsLocalService',
        );
      }
    } catch {
      reason = t('agentPrepareRequired');
    }
  }
  ctx.readinessText.textContent = reason;
  // The runtime row already announces loading and offers cancellation.
  ctx.readiness.hidden = !reason || ctx.modelLoading;
  const waiting = ctx.modelLoading || ctx.endpointPending || ctx.runtimeCleanup || ctx.cacheBusy;
  const endpoint = configuredEndpoint(ctx.endpointSettings);
  const canReconnect = !!(
    endpoint &&
    (!offline || endpoint.kind === 'loopback') &&
    (!isCloudEndpointKind(endpoint.kind) || ctx.hasEndpointKey(endpoint.kind))
  );
  ctx.prepareAction.textContent =
    ready && !writingBlocked
      ? ''
      : t(
          writingBlocked
            ? 'agentSettings'
            : ctx.selectedSource === 'service' && canReconnect
              ? 'agentReconnectService'
              : ctx.selectedSource === 'local' &&
                  (ctx.hasConfiguration || availableLocalCache) &&
                  (!offline || availableLocalCache || !!ctx.ggufFiles.files?.length)
                ? availableLocalCache
                  ? 'agentResumeModel'
                  : 'agentLoadModel'
                : 'agentSettings',
        );
  ctx.prepareAction.hidden =
    (ready && !writingBlocked) ||
    !ctx.enabled ||
    waiting ||
    ctx.runtimeCleanupFailed ||
    (!!ctx.inputText.trim() && !writingBlocked);
  ctx.refreshSendAvailability();
  ctx.loadingStatus.textContent = ctx.modelLoading
    ? [
        t('agentPreparing'),
        t('agentUseDevice'),
        ctx.loadingFraction === undefined ? '' : `${Math.round(ctx.loadingFraction * 100)}%`,
      ]
        .filter(Boolean)
        .join(' · ')
    : localReady
      ? t('agentUseDevice')
      : '';
  ctx.syncWriteDestination();
  ctx.runtimeRow.hidden =
    !ctx.loadingStatus.textContent || (ctx.panel.dataset.view === 'settings' && !ctx.modelLoading);
  ctx.note.hidden =
    ctx.selectedSource !== 'local' ||
    (ctx.modelLoading && ctx.panel.dataset.view === 'settings') ||
    (offline && !availableLocalCache && !localReady && !ctx.ggufFiles.files?.length);
  ctx.loadProgress.hidden = !ctx.modelLoading;
  if (ctx.loadingFraction === undefined) ctx.loadProgress.removeAttribute('value');
  else ctx.loadProgress.value = ctx.loadingFraction;
}
