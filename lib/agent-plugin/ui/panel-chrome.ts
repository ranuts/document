import { ButtonBuilder, Div, Section, Span, Svg, View } from '@alixex/ranview';
import { t } from '@ranuts/shared/i18n';
import { createViewHeader, labelViewBack } from './view-header';

export function compactSelect(
  className: string,
  options: Array<{ value: string; label: string }>,
  value: string,
): HTMLSelectElement {
  const select = View<HTMLSelectElement>('select')
    .class(className)
    .children(...options.map((item) => View('option').attr('value', item.value).text(item.label).build()))
    .build();
  select.value = value;
  return select;
}

export function extractModelName(url: string): string {
  try {
    return decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() || url);
  } catch {
    return url;
  }
}

export function createPanelDisableControl(onDisable: () => void) {
  const label = Span().build();
  const hint = View('p').class('agent-entry-note').build();
  const toggle = ButtonBuilder()
    .attr('type', 'button')
    .class('agent-enable-switch agent-disable-switch')
    .attr('role', 'switch')
    .attr('aria-checked', 'true')
    .on('click', onDisable)
    .build();
  const row = Div().class('agent-enable-row').children(label, toggle).build();
  return {
    row,
    hint,
    syncLabels(): void {
      label.textContent = t('agentEnable');
      hint.textContent = t('agentOffNote');
      toggle.setAttribute('aria-label', t('agentEnable'));
    },
  };
}

export function createPanelHistoryChrome(
  conversationListEl: HTMLElement,
  historyControlsEl: HTMLElement,
  onBack: () => void,
) {
  const historyIcon = Svg('svg')
    .attr('viewBox', '0 0 24 24')
    .attr('width', '18')
    .attr('height', '18')
    .attr('fill', 'none')
    .attr('stroke', 'currentColor')
    .attr('stroke-width', '1.6')
    .children(Svg('path').attr('d', 'M3 11a9 9 0 1 1 3 8M3 5v6h6M12 7v6l4 2').build())
    .build();
  const historyBtn = ButtonBuilder().attr('type', 'button').class('agent-history-toggle').children(historyIcon).build();
  const historyBack = ButtonBuilder().attr('type', 'button').on('click', onBack).build();
  const historyHeading = conversationListEl.querySelector('h2')!;
  const historyView = Section()
    .class('agent-history-view')
    .children(createViewHeader(historyHeading, historyBack), conversationListEl, historyControlsEl)
    .build();
  historyView.hidden = true;
  return {
    historyBtn,
    historyView,
    syncLabels(): void {
      labelViewBack(historyBack, t('agentBackToChat'));
      historyBtn.title = t('agentConversations');
      historyBtn.setAttribute('aria-label', t('agentConversations'));
    },
  };
}
