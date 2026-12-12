import { ButtonBuilder, Div, Span, Svg, View } from '@alixex/ranview';

/** Selection disclosure owns presentation only; toggling never reads or changes the editor. */
export function createComposerSelection() {
  const el = Div().class('agent-quote-context').attr('data-open', 'false').build();
  const label = Span().class('agent-selection-label').build();
  const icon = Svg('svg')
    .attr('class', 'agent-selection-chevron')
    .attr('viewBox', '0 0 20 20')
    .attr('width', '16')
    .attr('height', '16')
    .attr('aria-hidden', 'true')
    .attr('focusable', 'false')
    .children(
      Svg('path')
        .attr('d', 'm6 8 4 4 4-4')
        .attr('fill', 'none')
        .attr('stroke', 'currentColor')
        .attr('stroke-width', '1.4')
        .attr('stroke-linecap', 'round')
        .attr('stroke-linejoin', 'round')
        .build(),
    )
    .build();
  const trigger = ButtonBuilder()
    .class('agent-selection-toggle')
    .attr('type', 'button')
    .attr('aria-expanded', 'false')
    .children(label, icon)
    .build();
  const text = View('pre').class('agent-quoted-text').attr('tabindex', '-1').build();
  const reveal = Div()
    .class('agent-selection-reveal')
    .attr('id', `agent-selection-${crypto.randomUUID()}`)
    .attr('aria-hidden', 'true')
    .children(Div().class('agent-selection-clip').children(text).build())
    .build();
  trigger.setAttribute('aria-controls', reveal.id);
  label.id = `${reveal.id}-label`;
  reveal.setAttribute('role', 'region');
  reveal.setAttribute('aria-labelledby', label.id);
  reveal.inert = true;
  trigger.addEventListener('click', () => {
    const open = trigger.getAttribute('aria-expanded') !== 'true';
    trigger.setAttribute('aria-expanded', String(open));
    el.dataset.open = String(open);
    reveal.setAttribute('aria-hidden', String(!open));
    reveal.inert = !open;
    text.tabIndex = open ? 0 : -1;
  });
  el.append(trigger, reveal);
  return { el, trigger, label, text, reveal };
}
