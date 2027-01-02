import { ButtonBuilder, Li } from '@alixex/ranview';
import { renderMarkdown } from './markdown';
import type { ChatMessage } from './types';

export function findRestoredAnswer(history: readonly ChatMessage[], documentOnly: boolean): string {
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index];
    if (message.role === 'agent' && !message.interrupted && (!documentOnly || message.documentArtifact))
      return message.text;
  }
  return '';
}

export function findPriorHistoryRequest(history: readonly ChatMessage[], before: number): string {
  for (let index = before - 1; index >= 0; index--) if (history[index].role === 'user') return history[index].text;
  return '';
}

export interface HistoryExpansionOptions {
  row: HTMLElement;
  bubble: HTMLElement;
  message: ChatMessage;
  markdown: boolean;
  label: string;
  messagesEl: HTMLDivElement;
  isCurrent: () => boolean;
  presentMessage?: (bubble: HTMLElement, metadata?: Readonly<Record<string, unknown>>) => void;
}

export function attachHistoryExpansion(opts: HistoryExpansionOptions): void {
  const { row, bubble, message, markdown, label, messagesEl, isCurrent, presentMessage } = opts;
  const expand = ButtonBuilder().class('cui-history-expand').attr('type', 'button').text(label).build();
  expand.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isCurrent() || !messagesEl.contains(row)) return;
    const ownedFocus = document.activeElement === expand;
    if (markdown) {
      try {
        renderMarkdown(bubble, message.text);
        presentMessage?.(bubble, message.metadata);
      } catch {
        bubble.textContent = message.text;
      }
    } else bubble.textContent = message.text;
    expand.remove();
    if (ownedFocus) messagesEl.focus({ preventScroll: true });
  });
  row.append(expand);
}

/** Merge two adjacent `<details class="cui-activity">` blocks across a history page boundary. */
export function mergeAdjacentActivityDetails(
  fragment: HTMLElement,
  earlierButton: HTMLButtonElement | undefined,
  resizeObserver?: ResizeObserver,
): void {
  const previous = fragment.lastElementChild;
  const next = earlierButton?.nextElementSibling;
  if (previous?.matches('details.cui-activity') && next?.matches('details.cui-activity')) {
    const priorItems = previous.querySelector('ul')!;
    const summaryItem = Li().build();
    summaryItem.append(...Array.from(previous.querySelector('summary')!.childNodes));
    priorItems.append(summaryItem);
    next.querySelector('ul')!.prepend(...Array.from(priorItems.children));
    resizeObserver?.unobserve(previous);
    previous.remove();
  }
}

/** Locate the first visible message node to preserve scroll offset when prepending earlier history. */
export function findHistoryScrollAnchor(
  messagesEl: HTMLDivElement,
  earlierButton: HTMLButtonElement | undefined,
): Element | undefined {
  const bounds = messagesEl.getBoundingClientRect();
  const candidates = [
    ...messagesEl.querySelectorAll<HTMLElement>('.cui-bubble, .cui-activity summary, .cui-activity li'),
    ...Array.from(messagesEl.children).filter((node) => node !== earlierButton),
  ];
  return (
    candidates.find((node) => {
      const rect = node.getBoundingClientRect();
      return rect.bottom > bounds.top && rect.top < bounds.bottom;
    }) ??
    candidates[0] ??
    earlierButton?.nextElementSibling ??
    undefined
  );
}
