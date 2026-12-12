import { t } from '@ranuts/shared/i18n';
import type { LLMMessage } from '@ranuts/agent-core/llm/types';
import { DocumentToolAction, captureDocumentToolTarget } from '../document-tool-action';
import type { ReviewOutcome } from '../review-outcome';
import type { ActionPreview, ReviewOutcome as CardReviewOutcome } from './action-preview';
import type { AgentChatController, ChatTurn } from './controller';
import type { HistoryStorage } from './storage';
import { displayError } from './presentation';

export interface ToolReviewHost {
  getGeneration(): number;
  getConversationRevision(): number;
  getHistoryStorage(): HistoryStorage;
  getActiveSessionId(): string;
  getActiveQueueId(): string | undefined;
  getController(): AgentChatController | null;
  setActivity(activity: 'responding' | 'reviewing'): void;
  createPreview(): ActionPreview;
  registerPreview(card: ActionPreview, ownerId?: string): void;
  selectRefinement(card: ActionPreview): void;
  appendContent(el: HTMLElement): void;
}

export function waitForPanelToolReview(
  host: ToolReviewHost,
  action: DocumentToolAction,
  signal?: AbortSignal,
): Promise<ReviewOutcome<DocumentToolAction>> {
  const generation = host.getGeneration();
  const conversation = host.getConversationRevision();
  const originStorage = host.getHistoryStorage();
  const originSession = host.getActiveSessionId();
  return new Promise((resolve, reject) => {
    host.setActivity('reviewing');
    const card = host.createPreview();
    host.registerPreview(card, host.getActiveQueueId());
    const abortReview = () => card.invalidate();
    let settled = false;
    const settle = (outcome: CardReviewOutcome) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abortReview);
      if (
        !(outcome.action instanceof DocumentToolAction) ||
        generation !== host.getGeneration() ||
        conversation !== host.getConversationRevision()
      ) {
        reject(new Error(t('agentPlanExpired')));
        return;
      }
      host.setActivity('responding');
      resolve({ ...outcome, action: outcome.action });
    };
    // Refinement ends this execution attempt while retaining the unexecuted suggestion.
    card.show(
      action,
      (outcome, appliedAction) => {
        if (
          !settled ||
          outcome !== 'verified' ||
          generation !== host.getGeneration() ||
          conversation !== host.getConversationRevision() ||
          !(appliedAction instanceof DocumentToolAction)
        )
          return;
        const id = crypto.randomUUID();
        const feedback: LLMMessage[] = [
          {
            role: 'assistant',
            content: [{ type: 'tool_use', id, name: appliedAction.plan.tool, input: { ...appliedAction.plan.input } }],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                toolUseId: id,
                content: JSON.stringify({ status: 'verified', result: appliedAction.result }),
              },
            ],
          },
        ];
        const controller = host.getController();
        if (controller && host.getActiveSessionId() === originSession) controller.recordExternalMessages(feedback);
        else originStorage.save([...originStorage.load(), ...feedback]);
      },
      () => {
        settle({ status: 'cancelled', action });
        host.selectRefinement(card);
      },
      settle,
    );
    signal?.addEventListener('abort', abortReview, { once: true });
    if (signal?.aborted) abortReview();
    host.appendContent(card.el);
  });
}

export interface ApplyReplyHost {
  isEnabled(): boolean;
  isWritingReply(): boolean;
  setWritingReply(writing: boolean): void;
  setReplyAbort(abort: AbortController | null): void;
  getReplyAbort(): AbortController | null;
  getVersionToken(): string;
  acquireApplication(): ((status: 'success' | 'failed' | 'stopped') => void) | undefined;
  invalidatePlans(): void;
  appendTurn(turn: ChatTurn): void;
}

export async function applyPanelReply(
  host: ApplyReplyHost,
  text: string,
): Promise<'verified' | 'sent' | 'retry' | 'failed'> {
  if (!host.isEnabled() || host.isWritingReply()) return 'retry';
  const versionToken = host.getVersionToken();
  const release = host.acquireApplication();
  if (!release) {
    host.appendTurn({ role: 'status', text: t('agentApplyBusy') });
    return 'retry';
  }
  const abort = new AbortController();
  const owns = () => host.getVersionToken() === versionToken;
  let attempted = false;
  let applicationStatus: 'success' | 'failed' | 'stopped' = 'failed';
  let action: DocumentToolAction | undefined;
  host.setWritingReply(true);
  try {
    const target = captureDocumentToolTarget();
    if (target.context.kind !== 'word') throw new Error(t('agentWordOnly'));
    host.invalidatePlans();
    action = new DocumentToolAction(target, {
      tool: 'insert_text',
      input: { text, format: 'markdown' },
      readOnly: false,
    });
    attempted = true;
    host.setReplyAbort(abort);
    const outcome = await action.apply(abort.signal);
    abort.signal.throwIfAborted();
    if (!owns()) return 'failed';
    applicationStatus = outcome === 'verified' ? 'success' : 'failed';
    if (outcome === 'sent') host.appendTurn({ role: 'tool', text: t('agentPlanApplied') });
    return outcome;
  } catch (error) {
    if (abort.signal.aborted) applicationStatus = 'stopped';
    if (owns())
      host.appendTurn({
        role: abort.signal.aborted ? 'status' : 'error',
        text: abort.signal.aborted ? t('agentStopped') : attempted ? t('agentPlanUnverified') : displayError(error),
      });
    return attempted ? 'failed' : 'retry';
  } finally {
    action?.dispose();
    host.setWritingReply(false);
    if (host.getReplyAbort() === abort) host.setReplyAbort(null);
    release(applicationStatus);
  }
}
