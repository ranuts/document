import { Div, Span, View } from '@alixex/ranview';
import { t } from '@ranuts/shared/i18n';
import { displayError } from './presentation';
import { buildSeries, type SeriesInput } from '../fill-series';
import { textDifference, type ChangeReview } from './change-review';
import { mountPanelContext } from './panel-context';
export interface PreviewAction {
  target: {
    label: string;
    selectedText: string;
    reviewText?: string;
    editor?: string;
    context?: { kind: string; sheet?: string; page?: number };
  };
  plan: { tool: string; input: Readonly<Record<string, unknown>> };
  isCurrent(): boolean;
  cancel(): void;
  locate?(): void;
  readonly undo?: () => boolean;
  dispose?(): void;
  apply(signal?: AbortSignal): Promise<'sent' | 'verified'>;
  readonly review?: ChangeReview;
  readonly result?: unknown;
  revise?(text: string): PreviewAction;
}

export type ReviewOutcome = import('../review-outcome').ReviewOutcome<PreviewAction>;

/** Transient, text-only preview. Proposed actions are never persisted/replayed. */
export class ActionPreview {
  readonly el = Div().class('agent-plan-preview').attr('role', 'region').attr('tabindex', '-1').build();
  private readonly title = Span().class('agent-plan-heading').build();
  private readonly target = Span().class('agent-plan-target').build();
  private readonly beforeLabel = Span().build();
  private readonly before = View('pre').class('agent-plan-before').build();
  private readonly afterLabel = Span().class('agent-plan-proposed-label').build();
  private readonly content = View('pre').class('agent-plan-content').build();
  private readonly status = Span()
    .class('agent-plan-status')
    .attr('role', 'status')
    .attr('aria-atomic', 'true')
    .build();
  private readonly undoFeedback = Span().class('agent-plan-undo-feedback').attr('aria-live', 'polite').build();
  private readonly receiptActions = Div().class('agent-plan-buttons agent-plan-receipt-actions').build();
  private readonly receiptUndo = View('r-button').attr('type', 'text').class('agent-plan-receipt-undo').build();
  private readonly receiptLocate = View('r-button').attr('type', 'text').class('agent-plan-receipt-locate').build();
  private readonly applyButton = View('r-button').attr('type', 'primary').class('agent-plan-apply').build();
  private readonly copyButton = View('r-button').attr('type', 'text').class('agent-plan-copy').build();
  private readonly cancelButton = View('r-button').attr('type', 'text').class('agent-plan-cancel').build();
  private readonly editButton = View('r-button').attr('type', 'text').class('agent-plan-edit').build();
  private readonly refineButton = View('r-button').attr('type', 'text').class('agent-plan-refine').build();
  private readonly locateButton = View('r-button').attr('type', 'text').class('agent-plan-locate').build();
  private readonly draft = document.createElement('textarea');
  private readonly saveButton = View('r-button').attr('type', 'primary').class('agent-plan-save').build();
  private readonly discardButton = View('r-button').attr('type', 'text').class('agent-plan-discard').build();
  private readonly editor = Div().class('agent-plan-editor').build();
  private readonly comparison = Div().class('agent-plan-comparison').build();
  private readonly secondary = View('details').class('agent-plan-secondary').build() as HTMLDetailsElement;
  private readonly secondarySummary = View('summary').build();
  private readonly record = document.createElement('details');
  private action: PreviewAction | null = null;
  private settled = false;
  private refining = false;
  private returnFocus?: HTMLElement;
  private abort?: AbortController;
  private onApplied?: (outcome: 'sent' | 'verified', action: PreviewAction) => void;
  private onRefine?: (action: PreviewAction) => void;
  private onSettled?: (outcome: ReviewOutcome) => void;
  private context?: ReturnType<typeof mountPanelContext>;
  private readonly updateLanguage = () => {
    this.labels();
    if (this.action && !this.settled && this.editor.hidden) this.renderComparison(this.action.review);
  };
  constructor(
    private readonly options: {
      beforeApply?(): (status: 'success' | 'failed' | 'stopped') => void;
      onApplyStop?(): void;
    } = {},
  ) {
    this.draft.className = 'agent-plan-draft';
    this.draft.maxLength = 8000;
    this.editor.hidden = true;
    this.editor.append(
      this.draft,
      Div().class('agent-plan-buttons').children(this.saveButton, this.discardButton).build(),
    );
    this.secondary.append(
      this.secondarySummary,
      Div()
        .class('agent-plan-buttons')
        .children(this.editButton, this.refineButton, this.copyButton, this.locateButton)
        .build(),
    );
    this.secondary.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.secondary.open) {
        event.preventDefault();
        event.stopPropagation();
        this.secondary.open = false;
        this.secondarySummary.focus();
      }
    });
    this.record.className = 'agent-plan-record';
    this.record.hidden = true;
    this.receiptLocate.hidden = true;
    this.receiptActions.hidden = true;
    this.receiptUndo.hidden = true;
    this.undoFeedback.textContent = '';
    this.el.hidden = true;
    this.receiptActions.append(this.receiptLocate, this.receiptUndo);
    this.el.append(
      this.title,
      this.target,
      View('details')
        .class('agent-plan-original')
        .children(View('summary').children(this.beforeLabel).build(), this.before)
        .build(),
      this.afterLabel,
      this.content,
      this.comparison,
      this.editor,
      this.status,
      this.record,
      this.receiptActions,
      this.undoFeedback,
      Div()
        .class('agent-plan-buttons agent-plan-primary-buttons')
        .children(this.applyButton, this.cancelButton)
        .build(),
      this.secondary,
    );
    this.applyButton.addEventListener('click', () => void this.apply());
    this.locateButton.addEventListener('click', () => {
      const action = this.pending();
      if (!action || this.refining) return;
      try {
        action.locate?.();
      } catch (error) {
        this.status.textContent = displayError(error);
      }
    });
    this.receiptUndo.addEventListener('click', () => {
      if (this.el.dataset.state !== 'verified' || this.receiptUndo.hidden) return;
      const restoreFocus =
        document.activeElement === this.receiptUndo || this.receiptUndo.contains(document.activeElement);
      let undone = false;
      let uncertain = false;
      try {
        undone = this.action?.undo?.() === true;
      } catch {
        uncertain = true;
      }
      this.receiptUndo.hidden = true;
      this.receiptActions.hidden = this.receiptLocate.hidden;
      this.undoFeedback.textContent = t(
        uncertain ? 'agentUndoUnverified' : undone ? 'agentChangeUndone' : 'agentUndoUnavailable',
      );
      this.status.textContent = t(undone ? 'agentChangeUndone' : 'agentChangeVerified');
      if (undone) {
        this.undoFeedback.textContent = '';
        this.el.dataset.state = 'undone';
        this.receiptLocate.hidden = true;
        this.receiptActions.hidden = true;
      }
      if (restoreFocus) this.record.querySelector('summary')?.focus();
    });
    this.receiptLocate.addEventListener('click', () => {
      if (this.el.dataset.state !== 'verified') return;
      try {
        this.action?.locate?.();
      } catch (error) {
        this.undoFeedback.textContent = displayError(error);
      }
    });
    this.cancelButton.addEventListener('click', () => {
      if (this.el.dataset.state === 'applying') this.options.onApplyStop?.();
      this.hide();
    });
    this.copyButton.addEventListener('click', () => {
      void this.copy();
    });
    this.editButton.addEventListener('click', () => this.edit());
    this.refineButton.addEventListener('click', () => {
      const action = this.pending();
      if (action && !this.refining) this.onRefine?.(action);
    });
    this.saveButton.addEventListener('click', () => this.save());
    this.discardButton.addEventListener('click', () => this.discard());
    this.draft.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.discard();
      }
    });
    window.addEventListener('languagechange', this.updateLanguage);
    this.labels();
  }
  private labels(): void {
    this.title.textContent = t(
      this.action?.plan.tool === 'add_pdf_comment'
        ? 'agentAddPdfComment'
        : this.action?.plan.tool === 'clear_document'
          ? 'agentClearDocument'
          : 'agentPlanTitle',
    );
    this.el.setAttribute('aria-label', this.title.textContent);
    this.beforeLabel.textContent = t(
      this.action?.review?.kind === 'text' && this.action.review.anchor ? 'agentSelectionAnchor' : 'agentPlanBefore',
    );
    this.afterLabel.textContent = t('agentPlanAfter');
    this.secondarySummary.textContent = t('agentReviewActions');
    this.applyButton.textContent = t(
      this.action?.plan.tool === 'add_pdf_comment'
        ? 'agentAddPdfComment'
        : this.action?.plan.tool === 'clear_document'
          ? 'agentClearDocument'
          : this.action?.plan.tool === 'insert_text'
            ? this.action.target.selectedText
              ? 'agentReplaceContent'
              : 'agentInsertContent'
            : this.action?.plan.tool === 'replace_selection'
              ? 'agentReplaceContent'
              : 'agentPlanApply',
    );
    if (this.action?.review?.kind === 'cells')
      this.applyButton.textContent = t('agentWriteCells', { count: this.action.review.total });
    else if (this.action?.plan.tool === 'slide_action')
      this.applyButton.textContent = t(
        this.action.plan.input.action === 'add'
          ? 'agentReviewAddSlide'
          : this.action.plan.input.action === 'duplicate'
            ? 'agentReviewDuplicateSlide'
            : 'agentLocateTarget',
      );
    else if (this.action?.plan.tool === 'create_slide') this.applyButton.textContent = t('agentCreateSlides');
    else if (this.action?.plan.tool === 'add_slide_text') this.applyButton.textContent = t('agentAddSlideText');
    else if (this.action?.plan.tool === 'sort_range') this.applyButton.textContent = t('agentSortRange');
    else if (this.action?.plan.tool === 'add_comment') this.applyButton.textContent = t('agentAddComment');
    this.receiptUndo.textContent = t('agentUndoChange');
    this.locateButton.textContent = this.receiptLocate.textContent = t('agentLocateTarget');
    this.cancelButton.textContent = t(this.el.dataset.state === 'applying' ? 'agentStop' : 'agentPlanCancel');
    this.copyButton.textContent = t('agentCopy');
    this.editButton.textContent = t('agentEditProposal');
    this.refineButton.textContent = t('agentRefineProposal');
    this.saveButton.textContent = t('agentSaveProposal');
    this.discardButton.textContent = t('agentDiscardProposal');
    this.draft.setAttribute('aria-label', t('agentEditProposal'));
    const summary = this.record.querySelector('summary');
    if (summary) summary.textContent = t('agentViewChanges');
    const action = this.action;
    if (action) {
      if (this.el.dataset.state === 'pending' && !this.refining) {
        this.status.textContent =
          action.plan.tool === 'clear_document' && action.target.reviewText !== undefined
            ? t('agentClearImpact').replace('{count}', String(Array.from(action.target.reviewText).length))
            : action.plan.tool === 'create_slide'
              ? t('agentSlideFlowHint')
              : t('agentPlanReady');
      }
      const context = action.target.context;
      if (action.plan.tool === 'clear_document') {
        this.target.textContent = t('agentCurrentDocument');
        return;
      }
      if (context?.kind === 'cell') {
        const range =
          action.plan.tool === 'fill_series'
            ? buildSeries(action.plan.input as unknown as SeriesInput).range
            : (action.plan.input.range ?? action.plan.input.cell);
        const destination = action.plan.tool === 'sum_range' ? action.plan.input.target : undefined;
        this.target.textContent =
          [context.sheet, range ? `${range}${destination ? ` → ${destination}` : ''}` : undefined]
            .filter(Boolean)
            .join(' · ') || t('agentCurrentDocument');
        return;
      }
      if (context?.kind === 'pdf') {
        this.target.textContent = t('agentPdfPageContext', {
          page: String(action.plan.input.page ?? context.page ?? ''),
        });
        return;
      }
      if (context?.kind === 'slide') {
        if (action.plan.tool === 'create_slide') {
          this.target.textContent = t('agentCreateSlides');
          return;
        }
        const page =
          context.page === undefined ? t('agentCurrentDocument') : t('agentSlideContext', { page: context.page });
        this.target.textContent = [
          page,
          action.target.selectedText
            ? t(action.plan.tool === 'replace_selection' ? 'agentPlanSelection' : 'agentSelectionAnchor')
            : undefined,
        ]
          .filter(Boolean)
          .join(' · ');
        return;
      }
      this.target.textContent = `${context?.kind === 'word' || action.target.editor === 'word' ? t('agentCurrentDocument') : action.target.label} · ${
        action.plan.tool === 'clear_document'
          ? t('agentCurrentDocument')
          : action.plan.tool === 'fill_series'
            ? buildSeries(action.plan.input as unknown as SeriesInput).range
            : action.plan.tool === 'set_cell'
              ? action.plan.input.cell
              : ['add_comment', 'add_slide_text', 'add_pdf_comment'].includes(action.plan.tool)
                ? t(action.target.selectedText ? 'agentSelectionAnchor' : 'agentCurrentDocument')
                : t(action.target.selectedText ? 'agentPlanSelection' : 'agentPlanCursor')
      }`;
    }
  }
  show(
    action: PreviewAction,
    onApplied?: (outcome: 'sent' | 'verified', action: PreviewAction) => void,
    onRefine?: (action: PreviewAction) => void,
    onSettled?: (outcome: ReviewOutcome) => void,
  ): void {
    this.hide();
    this.action = action;
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    this.abort = new AbortController();
    this.onApplied = onApplied;
    this.onRefine = onRefine;
    this.onSettled = onSettled;
    this.refineButton.hidden = !onRefine;
    this.locateButton.hidden = !action.locate;
    this.settled = false;
    this.refining = false;
    for (const button of [this.editButton, this.refineButton, this.saveButton]) button.removeAttribute('disabled');
    this.el.dataset.state = 'pending';
    this.secondary.open = false;
    this.secondary.hidden = false;
    this.el.querySelector<HTMLDetailsElement>('.agent-plan-original')!.open = false;
    this.el.removeAttribute('aria-busy');
    this.title.hidden = false;
    this.el.querySelector<HTMLElement>('.agent-plan-primary-buttons')!.hidden = false;
    this.editor.hidden = true;
    this.draft.hidden = false;
    this.draft.disabled = false;
    this.editor.querySelector<HTMLElement>('.agent-plan-buttons')!.hidden = false;
    this.record.hidden = true;
    this.receiptLocate.hidden = true;
    this.receiptActions.hidden = true;
    this.receiptUndo.hidden = true;
    this.undoFeedback.textContent = '';
    this.record.open = false;
    this.record.replaceChildren();
    this.content.hidden = this.afterLabel.hidden = false;
    this.copyButton.hidden = action.plan.tool === 'clear_document';
    this.el.hidden = false;
    const original =
      action.plan.tool === 'create_slide'
        ? undefined
        : action.plan.tool === 'clear_document'
          ? action.target.reviewText
          : action.target.selectedText;
    this.before.textContent = original?.slice(0, 8000) ?? '';
    this.before.hidden = this.beforeLabel.hidden = !original;
    this.before.parentElement!.hidden = !original;
    this.content.textContent = String(
      action.plan.tool === 'create_slide'
        ? `${t('agentSlideTitleLabel')}: ${action.plan.input.title}\n\n${t('agentSlideBodyLabel')}:\n${action.plan.input.body}`
        : action.plan.tool === 'slide_action'
          ? action.plan.input.action === 'add'
            ? t('agentReviewAddSlide')
            : action.plan.input.action === 'duplicate'
              ? t('agentReviewDuplicateSlide')
              : t('agentSlideContext', { page: String(action.plan.input.page ?? '') })
          : action.plan.tool === 'clear_document'
            ? t('agentClearDocument')
            : action.plan.tool === 'fill_series'
              ? buildSeries(action.plan.input as unknown as SeriesInput)
                  .values.map((row) => row.join('\t'))
                  .join('\n')
              : action.plan.tool === 'set_cell'
                ? action.plan.input.value
                : (action.plan.input.text ?? JSON.stringify(action.plan.input)),
    );
    this.status.textContent =
      action.plan.tool === 'clear_document' && original !== undefined
        ? t('agentClearImpact').replace('{count}', String(Array.from(original).length))
        : t('agentPlanReady');
    if (action.plan.tool === 'clear_document') this.afterLabel.hidden = this.content.hidden = true;
    this.editButton.hidden =
      !action.revise ||
      !['insert_text', 'replace_selection', 'add_slide_text', 'add_comment', 'add_pdf_comment'].includes(
        action.plan.tool,
      );
    this.secondary.hidden = [this.editButton, this.refineButton, this.copyButton, this.locateButton].every(
      (button) => button.hidden,
    );
    this.renderComparison(action.review);
    this.applyButton.removeAttribute('disabled');
    this.labels();
    const context = mountPanelContext({
      isActive: () => this.action === action && !this.settled && !this.el.hidden,
      refresh: () => {
        if (this.action === action && !this.settled && !action.isCurrent()) this.invalidate();
      },
    });
    // Mount validates synchronously; it can settle or replace this review before
    // returning its owner. Dispose that owner instead of retaining stale listeners.
    if (this.action === action && !this.settled) this.context = context;
    else context.dispose();
  }
  private stopObserving(): void {
    const context = this.context;
    this.context = undefined;
    context?.dispose();
  }
  /** Only a live pending proposal can be used as unexecuted refinement context. */
  pending(): PreviewAction | undefined {
    return !this.settled && this.action?.isCurrent() ? this.action : undefined;
  }
  /** Retain the original permission while a candidate revision is generated. */
  setRefining(value: boolean): void {
    this.refining = value;
    if (this.settled || !this.action) return;
    if (!this.action.isCurrent()) {
      this.invalidate();
      return;
    }
    this.el.toggleAttribute('aria-busy', value);
    if (value) this.el.setAttribute('aria-busy', 'true');
    for (const button of [this.applyButton, this.editButton, this.refineButton, this.saveButton])
      button.toggleAttribute('disabled', value);
    this.draft.disabled = value;
  }
  private renderComparison(review?: ChangeReview): void {
    this.comparison.replaceChildren();
    this.comparison.hidden = !review;
    this.comparison.tabIndex = review ? 0 : -1;
    this.comparison.setAttribute('aria-label', t('agentViewChanges'));
    if (!review) return;
    if (review.kind === 'cells') {
      const table = document.createElement('table');
      const caption = document.createElement('caption');
      caption.textContent = t('agentCellImpact').replace('{count}', String(review.total));
      table.append(caption);
      const head = table.createTHead().insertRow();
      for (const text of [t('agentReviewCell'), t('agentPlanBefore'), t('agentPlanAfter')]) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = text;
        head.append(th);
      }
      const body = table.createTBody();
      for (const change of review.rows) {
        const row = body.insertRow();
        const th = document.createElement('th');
        th.scope = 'row';
        th.textContent = change.address;
        row.append(th);
        const before = row.insertCell();
        before.textContent = `${t(change.formula ? 'agentCalculatedValue' : 'agentReviewValue')}: ${change.before || t('agentEmptyCell')}`;
        if (change.formula) {
          const formula = document.createElement('code');
          formula.textContent = `${t('agentReviewFormula')}: ${change.formula}`;
          before.append(document.createElement('br'), formula);
        }
        row.insertCell().textContent = `${t('agentReviewValue')}: ${change.after || t('agentEmptyCell')}`;
      }
      this.comparison.append(table);
      if (review.sampled) {
        const note = document.createElement('p');
        note.textContent = t('agentReviewSample');
        this.comparison.append(note);
      }
      this.content.hidden = this.afterLabel.hidden = true;
      this.before.parentElement!.hidden = true;
    } else {
      const diff = textDifference(review.before.slice(0, 8000), review.after.slice(0, 8000));
      const pre = document.createElement('pre');
      pre.className = 'agent-plan-diff';
      pre.append(document.createTextNode(diff.prefix));
      for (const [tag, value, label] of [
        ['del', diff.removed, t('agentRemoved')],
        ['ins', diff.added, t('agentAdded')],
      ]) {
        if (!value) continue;
        const mark = document.createElement(tag);
        mark.append(document.createTextNode(`${label}: ${value}`));
        pre.append(mark);
      }
      pre.append(document.createTextNode(diff.suffix));
      this.comparison.append(pre);
      if (review.before.length > 8000 || review.after.length > 8000) {
        const note = document.createElement('p');
        note.textContent = t('agentReviewSample');
        this.comparison.append(note);
      }
      // Additions retain a separate selection anchor; they never imply deletion.
      if (review.anchor) this.before.textContent = review.anchor.slice(0, 8000);
      this.before.parentElement!.hidden = !review.anchor;
      this.content.hidden = this.afterLabel.hidden = true;
    }
  }
  private edit(): void {
    if (this.refining || !this.pending() || !this.action?.revise || this.editButton.hidden) return;
    this.draft.value = String(this.action.plan.input.text ?? '');
    this.editor.hidden = false;
    this.secondary.hidden = true;
    this.comparison.hidden = true;
    this.el.querySelector<HTMLElement>('.agent-plan-primary-buttons')!.hidden = true;
    this.draft.focus();
  }
  private discard(): void {
    this.editor.hidden = true;
    this.secondary.hidden = this.settled;
    this.comparison.hidden = !this.action?.review;
    this.el.querySelector<HTMLElement>('.agent-plan-primary-buttons')!.hidden = this.settled;
    if (!this.settled) this.focusReview();
  }
  private save(): void {
    if (!this.action?.revise || this.settled || this.refining) return;
    if (!this.action.isCurrent()) {
      this.invalidate();
      return;
    }
    try {
      const replacement = this.action.revise(this.draft.value);
      // Editing continues the same review; it must not cancel its awaiting task.
      const onSettled = this.onSettled;
      this.onSettled = undefined;
      this.show(replacement, this.onApplied, this.onRefine, onSettled);
      this.focusReview();
    } catch (error) {
      this.status.textContent = displayError(error);
      this.draft.focus();
    }
  }
  invalidate(): void {
    if (!this.action) return;
    this.abort?.abort();
    if (this.settled) return;
    this.action.cancel();
    this.settled = true;
    this.stopObserving();
    this.applyButton.setAttribute('disabled', '');
    this.status.textContent = t('agentPlanExpired');
    this.finish('expired');
    this.settle({ status: 'expired', action: this.action });
  }
  /** A successful refinement replaces the prior inert record; it never revives permission. */
  supersede(): void {
    if (!this.action || !['pending', 'expired'].includes(this.el.dataset.state ?? '')) return;
    this.invalidate();
    this.el.dataset.state = 'superseded';
    this.status.textContent = t('agentPlanSuperseded');
  }
  private focusReview(): void {
    // r-button's closed shadow root has no public imperative focus API. Return
    // focus to the named review group so the next Tab reaches its controls.
    this.el.focus();
  }
  hide(): void {
    const restore = this.el.contains(document.activeElement);
    this.abort?.abort();
    this.action?.cancel();
    this.action?.dispose?.();
    if (this.action) this.settle({ status: 'cancelled', action: this.action });
    this.action = null;
    this.stopObserving();
    this.el.hidden = true;
    if (restore && this.returnFocus?.isConnected) this.returnFocus.focus();
  }
  private async copy(): Promise<void> {
    const action = this.action;
    if (!action) return;
    try {
      await navigator.clipboard.writeText(this.content.textContent ?? '');
      if (this.action === action) this.copyButton.textContent = t('agentCopied');
    } catch {
      if (this.action === action) this.status.textContent = t('agentCopyFailed');
    }
  }
  private async apply(): Promise<void> {
    if (!this.action || this.settled || this.refining) return;
    const action = this.action;
    let release: ((status: 'success' | 'failed' | 'stopped') => void) | undefined;
    try {
      release = this.options.beforeApply?.();
    } catch (error) {
      this.status.textContent = displayError(error);
      return;
    }
    let outcome: ReviewOutcome | undefined;
    try {
      this.settled = true;
      this.stopObserving();
      this.applyButton.setAttribute('disabled', '');
      this.el.dataset.state = 'applying';
      this.el.setAttribute('aria-busy', 'true');
      this.secondary.open = false;
      this.secondary.hidden = true;
      this.editButton.hidden = this.refineButton.hidden = true;
      this.copyButton.hidden = true;
      this.status.textContent = t('agentPlanApplying');
      this.labels();
      // Apply owns this callback until its actual promise settles. pending() is
      // deliberately false now; hide/invalidate must not release its queue early.
      const signal = this.abort?.signal;
      const onSettled = this.onSettled;
      const onApplied = this.onApplied;
      this.onSettled = undefined;
      try {
        const result = await action.apply(signal);
        if (signal?.aborted || this.action !== action) {
          if (this.action === action) {
            this.status.textContent = t('agentStopped');
            this.finish('cancelled');
          }
          outcome = { status: 'cancelled', action };
        } else {
          onApplied?.(result, action);
          this.status.textContent = t(result === 'verified' ? 'agentPlanVerified' : 'agentPlanApplied');
          this.finish(result);
          outcome = { status: result, action };
        }
      } catch (error) {
        if (this.action === action) {
          this.status.textContent = signal?.aborted ? t('agentStopped') : displayError(error);
          this.finish('failed');
        }
        outcome = signal?.aborted ? { status: 'cancelled', action } : { status: 'failed', action, error };
      }
      onSettled?.(outcome);
    } finally {
      release?.(outcome?.status === 'verified' ? 'success' : outcome?.status === 'cancelled' ? 'stopped' : 'failed');
    }
  }

  private settle(outcome: ReviewOutcome): void {
    const callback = this.onSettled;
    this.onSettled = undefined;
    callback?.(outcome);
  }
  private finish(state: string): void {
    const restore = this.el.contains(document.activeElement);
    this.el.dataset.state = state;
    this.secondary.open = false;
    this.secondary.hidden = true;
    this.el.removeAttribute('aria-busy');
    this.el.querySelector<HTMLElement>('.agent-plan-primary-buttons')!.hidden = true;
    this.editor.hidden = true;
    this.editor.querySelector<HTMLElement>('.agent-plan-buttons')!.hidden = true;
    this.record.replaceChildren();
    const summary = document.createElement('summary');
    summary.textContent = t('agentViewChanges');
    this.record.append(summary);
    this.receiptLocate.hidden = state !== 'verified' || !this.action?.locate;
    this.receiptUndo.hidden = state !== 'verified' || !this.action?.undo;
    this.receiptActions.hidden = this.receiptUndo.hidden && this.receiptLocate.hidden;
    if (state === 'verified' && this.receiptUndo.hidden) this.status.textContent = t('agentChangeVerified');
    if (state === 'verified') {
      const undo = document.createElement('p');
      undo.className = 'agent-plan-undo';
      undo.textContent = t('agentUndoInEditor');
      this.record.append(undo);
      if (this.action?.plan.tool === 'create_slide') {
        const result = this.action.result as { added?: number; page?: number } | undefined;
        if (result?.added) this.status.textContent = t('agentSlidesAdded', { count: result.added });
        if (result?.page)
          this.target.textContent = t('agentSlideContext', {
            page: result.added && result.added > 1 ? `${result.page}–${result.page + result.added - 1}` : result.page,
          });
      }
    }
    if (this.comparison.childNodes.length) {
      const comparison = this.comparison.cloneNode(true) as HTMLElement;
      comparison.hidden = false;
      this.record.append(comparison);
      if (this.action?.review?.kind === 'text' && this.action.review.anchor) {
        const anchor = document.createElement('p');
        anchor.textContent = `${t('agentSelectionAnchor')}: ${this.action.review.anchor.slice(0, 8000)}`;
        this.record.append(anchor);
      }
    } else {
      for (const [label, value] of [
        [t('agentPlanBefore'), this.before.textContent],
        [t('agentPlanAfter'), this.content.textContent],
      ]) {
        const heading = document.createElement('p');
        heading.textContent = label;
        const pre = document.createElement('pre');
        pre.textContent = value;
        this.record.append(heading, pre);
      }
    }
    this.record.hidden = false;
    this.comparison.hidden = true;
    this.content.hidden = this.afterLabel.hidden = true;
    this.before.parentElement!.hidden = true;
    this.title.hidden = true;
    if (restore && this.returnFocus?.isConnected) this.returnFocus.focus();
  }
  dispose(): void {
    this.hide();
    window.removeEventListener('languagechange', this.updateLanguage);
  }
}
