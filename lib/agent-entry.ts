import { ButtonBuilder, Div, Header, Label, View } from '@alixex/ranview';
import { t } from '@ranuts/shared/i18n';
import { isEmbedMode } from './embed-mode';
import { readAssistantEnabled, saveAssistantEnabled } from './agent-preferences';
import { createSidebarEntry } from './agent-plugin/ui/sidebar-entry';
import { mountPanelViewport } from './agent-plugin/ui/panel-viewport';

/** Keep the discovery and opt-in surface independent of the inference runtime. */
export function createAgentEntry() {
  let enabled = readAssistantEnabled();
  let open = false;
  let disposed = false;
  let busy = false;
  let runtime: typeof import('./agent-plugin/agent-plugin') | undefined;
  const title = View('strong').build();
  const close = ButtonBuilder().attr('type', 'button').class('agent-panel-close').text('×').build();
  const header = Header().class('agent-panel-header').children(title, close).build();
  const heading = View('h2').build();
  const intro = View('p').build();
  const label = Label().attr('for', 'agent-enable').build();
  const toggle = ButtonBuilder()
    .attr('type', 'button')
    .id('agent-enable')
    .class('agent-enable-switch')
    .attr('role', 'switch')
    .build();
  const row = Div().class('agent-enable-row').children(label, toggle).build();
  const note = View('p').class('agent-entry-note').attr('role', 'status').build();
  const status = View('p').class('agent-entry-note').build();
  const welcome = Div().class('agent-welcome').children(heading, intro, row, status, note).build();
  const shell = View('aside')
    .class('agent-panel agent-onboarding agent-panel-hidden')
    .attr('aria-label', t('agentTitle'))
    .children(header, welcome)
    .build();
  if (!isEmbedMode()) document.body.append(shell);
  let viewportDispose = mountPanelViewport(shell);
  const mountSidebar = () =>
    createSidebarEntry(
      () => {
        void show(!open);
      },
      () => t('agentOpenTip'),
      () => !disposed && !isEmbedMode(),
    );
  let sidebar = mountSidebar();
  const sync = () => {
    title.textContent = t('agentTitle');
    heading.textContent = t('agentWelcome');
    intro.textContent = t('agentIntro');
    label.textContent = t('agentEnable');
    status.textContent = t('agentDefaultOff');
    toggle.setAttribute('aria-label', t('agentEnable'));
    toggle.setAttribute('aria-checked', String(enabled));
    toggle.disabled = busy;
    close.setAttribute('aria-label', t('agentClose'));
    sidebar.update(true, open);
  };
  async function setEnabled(next: boolean): Promise<void> {
    if (busy || disposed) return;
    busy = true;
    sync();
    note.textContent = '';
    try {
      if (next) {
        runtime ??= await import('./agent-plugin/agent-plugin');
        if (disposed) return;
        runtime.createAgentPanel({
          background: true,
          externalEntry: true,
          onDisable: () => setEnabled(false),
          onClose: () => {
            void show(false);
          },
        });
        await runtime.setAgentPanelEnabled(true);
      } else {
        enabled = false;
        saveAssistantEnabled(false);
        shell.classList.toggle('agent-panel-hidden', !open);
        await runtime?.setAgentPanelEnabled(false);
      }
      if (disposed) return;
      enabled = next;
      saveAssistantEnabled(next);
      await show(open);
    } catch (error) {
      enabled = false;
      saveAssistantEnabled(false);
      shell.classList.toggle('agent-panel-hidden', !open);
      note.textContent =
        error instanceof Error && error.message === t('agentModelCleanupFailed')
          ? error.message
          : t('agentSetupFailed');
      await show(open);
    } finally {
      busy = false;
      if (!disposed) sync();
    }
  }
  async function show(next: boolean): Promise<void> {
    if (disposed || isEmbedMode()) return;
    open = next;
    if (enabled && next && !runtime) {
      await setEnabled(true);
      return;
    }
    shell.classList.toggle('agent-panel-hidden', !next || enabled);
    runtime?.setAgentPanelOpen(next && enabled);
    document.body.classList.toggle('agent-docked', next);
    sync();
    if (next && !enabled) toggle.focus();
    if (!next) sidebar.focus();
  }
  toggle.addEventListener('click', () => {
    void setEnabled(!enabled);
  });
  close.addEventListener('click', () => {
    void show(false);
  });
  shell.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      void show(false);
    }
  });
  const onLanguage = () => {
    sync();
    note.textContent = t('agentStartNote');
  };
  window.addEventListener('languagechange', onLanguage);
  note.textContent = t('agentStartNote');
  sync();
  const onPageHide = (event: PageTransitionEvent) => {
    sidebar.dispose();
    viewportDispose();
    if (!event.persisted) {
      disposed = true;
      window.removeEventListener('languagechange', onLanguage);
    }
  };
  // Preserve the shell after a BFCache restore; no model is restarted.
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted && !disposed) {
      sidebar = mountSidebar();
      viewportDispose = mountPanelViewport(shell);
      sync();
    }
  };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  return {
    toggle: () => {
      void show(!open);
    },
  };
}
