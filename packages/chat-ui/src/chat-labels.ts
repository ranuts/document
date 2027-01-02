import { updateCopyButton, updateResultPresentation, updateSaveButton } from './message-renderer';
import type { ChatViewLabels } from './types';

export interface ChatLabelsTarget {
  messagesEl: HTMLDivElement;
  input: HTMLTextAreaElement;
  scrollBtn: HTMLButtonElement;
  emptyEl: HTMLDivElement;
  emptyTitle: HTMLDivElement;
  earlierButton?: HTMLButtonElement;
  actionLabels: WeakMap<HTMLButtonElement, () => string>;
}

/** Re-apply localized labels across all live chat-view controls and rendered rows. */
export function applyChatViewLabels(target: ChatLabelsTarget, labels: ChatViewLabels): void {
  const { messagesEl, input, scrollBtn, emptyEl, emptyTitle, earlierButton, actionLabels } = target;
  messagesEl.setAttribute('aria-label', labels.conversation?.trim() || 'Conversation');
  input.placeholder = labels.placeholder ?? '';
  input.setAttribute('aria-label', labels.placeholder ?? 'Message');
  scrollBtn.setAttribute('aria-label', labels.scrollLatest ?? 'Scroll to latest');
  if (earlierButton) earlierButton.textContent = labels.loadEarlier ?? 'Load earlier messages';
  for (const button of messagesEl.querySelectorAll<HTMLButtonElement>('.cui-history-expand'))
    button.textContent = labels.expandMessage ?? 'Show full message';
  for (const button of messagesEl.querySelectorAll<HTMLButtonElement>('.cui-copy')) updateCopyButton(button, labels);
  for (const button of messagesEl.querySelectorAll<HTMLElement>('.cui-apply, .cui-apply-status')) {
    const state = button.dataset.state;
    button.title = labels.applyTip ?? 'Insert at the cursor or replace the selected text';
    button.textContent =
      state === 'verified'
        ? (labels.applied ?? 'Written')
        : state === 'pending'
          ? (labels.applying ?? 'Writing…')
          : state === 'failed' || state === 'sent'
            ? (labels.checkDocument ?? 'Check document')
            : (labels.applyMessage ?? 'Write to document');
  }
  for (const button of messagesEl.querySelectorAll<HTMLButtonElement>('.cui-follow-up'))
    button.textContent = actionLabels.get(button)?.() ?? button.textContent;
  for (const button of messagesEl.querySelectorAll<HTMLButtonElement>('.cui-save')) updateSaveButton(button, labels);
  for (const button of messagesEl.querySelectorAll('.cui-restore'))
    button.textContent = labels.restore ?? 'Restore request';
  for (const header of messagesEl.querySelectorAll<HTMLElement>('.cui-result-header'))
    updateResultPresentation(header.parentElement!, labels);
  if (emptyEl.parentElement) emptyTitle.textContent = labels.empty ?? '';
}
