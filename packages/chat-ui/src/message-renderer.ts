import { ButtonBuilder, Div, Li, Span, Ul, View } from '@alixex/ranview';
import { ICON_COPIED, ICON_COPY, ICON_COPY_ERROR, ICON_DRAFT } from './icons';
import type { ChatMessage, ChatViewLabels, ChatViewOptions } from './types';

export function updateCopyButton(button: HTMLButtonElement, labels: ChatViewLabels): void {
  const state = button.dataset.state;
  button.innerHTML = state === 'copied' ? ICON_COPIED : state === 'failed' ? ICON_COPY_ERROR : ICON_COPY;
  button.title =
    state === 'copied'
      ? (labels.copied ?? 'Copied')
      : state === 'failed'
        ? (labels.copyFailed ?? 'Could not copy')
        : (labels.copy ?? 'Copy');
  button.setAttribute('aria-label', button.title);
}

/** Result identity follows host metadata, never model prose or tool receipts. */
export function updateSaveButton(button: HTMLButtonElement, labels: ChatViewLabels): void {
  button.textContent =
    button.dataset.state === 'saved'
      ? (labels.savedMessage ?? 'Saved')
      : button.dataset.state === 'failed'
        ? (labels.saveFailed ?? 'Save failed · Retry')
        : button.dataset.state === 'pending'
          ? (labels.savingMessage ?? 'Saving…')
          : (labels.saveMessage ?? 'Save result');
}

export function updateResultPresentation(row: HTMLElement, labels: ChatViewLabels): void {
  if (!row.hasAttribute('data-document-artifact') && !row.hasAttribute('data-interrupted')) return;
  let header = row.querySelector<HTMLElement>('.cui-result-header');
  if (!header) {
    const icon = Span().class('cui-result-icon').attr('aria-hidden', 'true').build();
    icon.innerHTML = ICON_DRAFT;
    header = Div().class('cui-result-header').children(icon, Span().class('cui-result-label').build()).build();
    row.prepend(header);
  }
  const label = row.hasAttribute('data-interrupted')
    ? (labels.incomplete ?? 'Incomplete response')
    : (labels.documentDraft ?? 'Document draft');
  header.querySelector<HTMLElement>('.cui-result-label')!.textContent = label;
  row.setAttribute('role', 'article');
  row.setAttribute('aria-label', label);
}

export function appendToolActivityRow(
  destination: HTMLElement,
  visibleText: string,
  restored: boolean,
  resizeObserver?: ResizeObserver,
): HTMLSpanElement {
  const last = destination.lastElementChild;
  let group: Element = last?.matches('.cui-activity') ? last : Div().class('cui-activity').build();
  const item = Span().text(visibleText).build();
  if (group !== last) {
    if (restored) {
      group = View('details')
        .class('cui-activity')
        .children(View('summary').children(item).build(), Ul().build())
        .build();
    } else {
      group.append(item);
    }
    destination.append(group);
  } else {
    let previous: Element;
    if (group.tagName !== 'DETAILS') {
      previous = group.firstElementChild!;
      const details = View('details').class('cui-activity').children(View('summary').build(), Ul().build()).build();
      resizeObserver?.unobserve(group);
      group.replaceWith(details);
      group = details;
    } else {
      previous = group.querySelector('summary')!.firstElementChild!;
    }
    const li = Li()
      .children(previous as HTMLElement)
      .build();
    group.querySelector('ul')!.append(li);
    group.querySelector('summary')!.replaceChildren(item);
  }
  resizeObserver?.observe(group);
  return item;
}

export interface MessageActionsHost {
  options: ChatViewOptions;
  labels(): ChatViewLabels;
  isDisposed(): boolean;
  isRunning(): boolean;
  isComposing(): boolean;
  hasInputDraft(): boolean;
  messagesEl: HTMLElement;
  feedbackEl: HTMLElement;
  copyTimers: Map<HTMLButtonElement, ReturnType<typeof setTimeout>>;
  actionLabels: WeakMap<HTMLButtonElement, () => string>;
  setInput(text: string): void;
  focus(): void;
}

export function buildMessageActions(
  host: MessageActionsHost,
  row: HTMLElement,
  message: ChatMessage,
  request: string,
): HTMLDivElement {
  const actions = Div().class('cui-message-actions').build();
  if (message.role === 'agent') {
    const copy = ButtonBuilder().class('cui-copy').attr('type', 'button').build();
    updateCopyButton(copy, host.labels());
    copy.addEventListener('click', async () => {
      if (host.isDisposed() || copy.disabled) return;
      clearTimeout(host.copyTimers.get(copy));
      host.copyTimers.delete(copy);
      host.feedbackEl.textContent = '';
      copy.disabled = true;
      let state: 'copied' | 'failed';
      try {
        await navigator.clipboard.writeText(row.dataset.source ?? message.text);
        state = 'copied';
      } catch {
        state = 'failed';
      } finally {
        copy.disabled = false;
      }
      if (host.isDisposed() || !host.messagesEl.contains(row)) return;
      copy.dataset.state = state;
      updateCopyButton(copy, host.labels());
      host.feedbackEl.textContent = copy.title;
      host.copyTimers.set(
        copy,
        setTimeout(() => {
          host.copyTimers.delete(copy);
          delete copy.dataset.state;
          updateCopyButton(copy, host.labels());
        }, 1800),
      );
    });
    actions.append(copy);

    if (host.options.onSaveMessage && !message.interrupted) {
      const save = ButtonBuilder()
        .class('cui-save')
        .attr('type', 'button')
        .text(host.labels().saveMessage ?? 'Save result')
        .build();
      save.addEventListener('click', async () => {
        const text = row.dataset.source ?? message.text;
        if (host.isDisposed() || host.isRunning() || save.disabled || !text.trim()) return;
        save.disabled = true;
        save.dataset.state = 'pending';
        updateSaveButton(save, host.labels());
        let outcome: 'saved' | 'failed' | 'cancelled' | void;
        try {
          outcome = await host.options.onSaveMessage!(text, message.metadata);
        } catch {
          outcome = 'failed';
        }
        if (host.isDisposed() || !host.messagesEl.contains(row)) return;
        save.dataset.state = outcome === 'saved' || outcome === 'failed' ? outcome : '';
        save.disabled = false;
        updateSaveButton(save, host.labels());
        if (outcome === 'saved' || outcome === 'failed') host.feedbackEl.textContent = save.textContent;
      });
      actions.append(save);
    }

    if (!message.interrupted && !message.copyOnly) {
      for (const action of (host.options.getMessageActions?.(message) ?? []).slice(0, 2)) {
        const button = ButtonBuilder().class('cui-follow-up').attr('type', 'button').text(action.label).build();
        host.actionLabels.set(
          button,
          () => host.options.getMessageActions?.(message).find((item) => item.id === action.id)?.label ?? action.label,
        );
        button.addEventListener('click', () => {
          if (
            host.isComposing() ||
            host.isDisposed() ||
            host.isRunning() ||
            row.hasAttribute('data-interrupted') ||
            !host.messagesEl.contains(row)
          )
            return;
          const source = row.dataset.source ?? message.text;
          if (source.trim()) action.run(source);
        });
        actions.append(button);
      }
    }

    if (
      host.options.onApplyMessage &&
      (host.options.canApplyMessage?.() ?? true) &&
      (!host.options.requireDocumentArtifact || message.documentArtifact === true) &&
      !message.interrupted &&
      !message.copyOnly
    ) {
      const apply = ButtonBuilder().class('cui-apply').attr('type', 'button').build();
      apply.textContent = host.labels().applyMessage ?? 'Write to document';
      apply.title = host.labels().applyTip ?? 'Insert at the cursor or replace the selected text';
      apply.addEventListener('click', async () => {
        const source = row.dataset.source ?? message.text;
        if (apply.disabled || host.isRunning() || !source.trim()) return;
        apply.disabled = true;
        apply.dataset.state = 'pending';
        apply.textContent = host.labels().applying ?? 'Writing…';
        let result: 'verified' | 'sent' | 'retry' | 'failed';
        try {
          result = await host.options.onApplyMessage!(source);
        } catch {
          result = 'failed';
        }
        apply.dataset.state = result;
        const labels = host.labels();
        apply.textContent =
          result === 'verified'
            ? (labels.applied ?? 'Written')
            : result === 'retry'
              ? (labels.applyMessage ?? 'Write to document')
              : (labels.checkDocument ?? 'Check document');
        apply.disabled = result !== 'retry' || host.isRunning();
        if (result !== 'retry' && row.contains(apply)) {
          const receipt = Span().class('cui-apply-status').attr('role', 'status').text(apply.textContent).build();
          receipt.dataset.state = result;
          const restoreFocus = document.activeElement === apply;
          apply.replaceWith(receipt);
          if (restoreFocus && row.isConnected && !host.isDisposed()) copy.focus();
        }
      });
      actions.prepend(apply);
    }
  }

  if ((message.role === 'error' || message.role === 'status') && request) {
    const draft = request;
    const restore = ButtonBuilder().class('cui-restore').attr('type', 'button').build();
    restore.textContent = host.labels().restore ?? 'Restore request';
    restore.addEventListener('click', () => {
      if (host.isRunning() || host.hasInputDraft()) return;
      host.setInput(draft);
      host.focus();
    });
    actions.append(restore);
  }
  return actions;
}
