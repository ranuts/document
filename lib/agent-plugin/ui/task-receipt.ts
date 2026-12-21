import { Li, Ul, View } from '@alixex/ranview';
import { t } from '@ranuts/shared/i18n';
import type { AgentEvent } from '@ranuts/agent-core/runtime';
const states = ['verified', 'sent', 'failed', 'cancelled'] as const;
type State = (typeof states)[number];
const keys = {
  verified: 'agentChangesVerified',
  sent: 'agentChangesSent',
  failed: 'agentChangesFailed',
  cancelled: 'agentChangesCancelled',
} as const;
/** A flat, collapsed receipt of actual settled write outcomes; never a task permission. */
export function createTaskReceipt() {
  const summary = View('summary').build();
  const list = Ul().build();
  const limit = View('p').class('agent-task-receipt-limit').build();
  limit.hidden = true;
  const el = View('details').class('agent-task-receipt').children(summary, list, limit).build() as HTMLDetailsElement;
  el.hidden = true;
  const outcomes: Array<{ status: State; target: string }> = [];
  const counts: Record<State, number> = { verified: 0, sent: 0, failed: 0, cancelled: 0 };
  let disposed = false;
  const render = () => {
    summary.textContent =
      `${t('agentViewChanges')} · ` +
      states
        .map((status) => {
          const count = counts[status];
          return count ? t(keys[status], { count }) : '';
        })
        .filter(Boolean)
        .join(' · ');
    list.replaceChildren(
      ...outcomes.map((outcome) =>
        Li()
          .text(`${outcome.target} · ${t(keys[outcome.status], { count: 1 })}`)
          .build(),
      ),
    );
    const total = states.reduce((count, status) => count + counts[status], 0);
    limit.hidden = total <= outcomes.length;
    limit.textContent = limit.hidden ? '' : t('agentReceiptDetailsLimit', { shown: outcomes.length, total });
    el.hidden = total === 0;
  };
  window.addEventListener('languagechange', render);
  return {
    el,
    observe(event: AgentEvent) {
      if (
        event.type !== 'tool_result' ||
        event.readOnlyHint !== false ||
        event.recoverable ||
        event.limitReason ||
        disposed
      )
        return;
      let data: { status?: State; target?: string };
      try {
        data = JSON.parse(event.content);
      } catch {
        data = {};
      }
      const status = event.isError ? 'failed' : states.includes(data?.status as State) ? data.status : undefined;
      if (!status) return;
      counts[status]++;
      if (outcomes.length < 16)
        outcomes.push({
          status,
          target: typeof data?.target === 'string' ? data.target.slice(0, 200) : t('agentCurrentDocument'),
        });
      render();
    },
    dispose() {
      disposed = true;
      window.removeEventListener('languagechange', render);
    },
  };
}
