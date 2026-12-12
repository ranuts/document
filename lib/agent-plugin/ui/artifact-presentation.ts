import { ButtonBuilder, Div, View } from '@alixex/ranview';
import { validatePayload, payloadText, type ArtifactPayload } from '../artifacts/payload';
import { artifactFilename, exportPayload, type ArtifactExportFormat } from '../artifacts/export';
export interface ArtifactPresentationLabels {
  titleField?: string;
  textField?: string;
  export: string;
  import: string;
  importHint: string;
  preview: string;
  next: string;
  previous: string;
  structuredHint: string;
}
/** Bounded editable data page. A hidden JSON owner keeps draft capture and AI review lossless. */
export function createArtifactPresentation(
  text: HTMLTextAreaElement,
  labels: ArtifactPresentationLabels,
  initial?: ArtifactPayload,
  title: () => string = () => 'artifact',
) {
  const el = Div().class('agent-artifact-presentation').build();
  const preview = Div().class('agent-artifact-data-preview').build();
  const abort = new AbortController();
  const kind = initial?.kind ?? 'text';
  let page = 0;
  let committing = false;
  let disabled = false;
  function payload(): ArtifactPayload {
    const data =
      kind === 'text' ? { kind: 'text' as const, text: text.value } : validatePayload(JSON.parse(text.value));
    if (data.kind !== kind) throw new Error('Changed artifact kind');
    return data;
  }
  function render() {
    preview.replaceChildren();
    if (kind === 'text') return;
    const data = payload();
    if (data.kind === 'table') {
      page = Math.min(page, Math.max(0, Math.ceil(data.rows.length / 10) - 1));
      const head = View('tr').build();
      for (const [columnIndex, column] of data.columns.entries()) {
        head.append(
          View('th')
            .children(
              field(column, `${labels.preview} · ${columnIndex + 1}`, (value) => {
                data.columns[columnIndex] = value;
                commit(data);
              }),
            )
            .build(),
        );
      }
      const table = View('table').children(head).build();
      for (const [rowIndex, row] of data.rows.slice(page * 10, page * 10 + 10).entries()) {
        const tr = View('tr').build();
        for (const [columnIndex, value] of row.entries()) {
          tr.append(
            View('td')
              .children(
                field(value, `${data.columns[columnIndex]} · ${page * 10 + rowIndex + 1}`, (value) => {
                  data.rows[page * 10 + rowIndex][columnIndex] = value;
                  commit(data);
                }),
              )
              .build(),
          );
        }
        table.append(tr);
      }
      preview.append(table);
      pages(Math.max(1, Math.ceil(data.rows.length / 10)));
    } else if (data.kind === 'slides') {
      page = Math.min(page, data.slides.length - 1);
      preview.append(
        field(data.slides[page].title, `${labels.titleField ?? labels.preview} · ${page + 1}`, (value) => {
          data.slides[page].title = value;
          commit(data);
        }),
        field(data.slides[page].body, `${labels.textField ?? labels.preview} · ${page + 1}`, (value) => {
          data.slides[page].body = value;
          commit(data);
        }),
      );
      pages(data.slides.length);
    }
  }
  function commit(data: ArtifactPayload) {
    text.value = payloadText(data);
    committing = true;
    try {
      text.dispatchEvent(new Event('input'));
    } finally {
      committing = false;
    }
  }
  function field(value: string, label: string, change: (value: string) => void) {
    const input = View('textarea')
      .class('agent-artifact-cell')
      .attr('aria-label', label)
      .build() as HTMLTextAreaElement;
    input.rows = Math.min(4, Math.max(1, Math.ceil(value.length / 60), value.split('\n').length));
    input.disabled = disabled;
    input.value = value;
    input.maxLength = 16384;
    input.addEventListener('input', () => change(input.value));
    return input;
  }
  function pages(count: number) {
    for (const [label, step] of [
      [labels.previous, -1],
      [labels.next, 1],
    ] as const) {
      const button = ButtonBuilder().attr('type', 'button').text(label).build();
      button.dataset.unavailable = String(page + step < 0 || page + step >= count);
      button.disabled = disabled || button.dataset.unavailable === 'true';
      button.addEventListener('click', () => {
        page += step;
        render();
      });
      preview.append(button);
    }
    preview.append(document.createTextNode(` ${page + 1} / ${count}`));
  }
  const summary = View('summary').text(labels.export).build();
  const hint = View('p').text(labels.structuredHint).build();
  const disclosure = View('details').children(summary).build();
  if (kind !== 'text') disclosure.append(hint);
  for (const format of ['txt', 'md', 'csv', 'json'] as ArtifactExportFormat[]) {
    const button = ButtonBuilder().attr('type', 'button').text(format.toUpperCase()).build();
    button.hidden = format === 'csv' && kind !== 'table';
    button.disabled = disabled;
    button.addEventListener('click', () => {
      try {
        const output = exportPayload(payload(), format);
        const url = URL.createObjectURL(
          new Blob([output], {
            type:
              format === 'json'
                ? 'application/json'
                : format === 'csv'
                  ? 'text/csv;charset=utf-8'
                  : 'text/plain;charset=utf-8',
          }),
        );
        const a = View('a').attr('href', url).attr('download', artifactFilename(title(), format)).build();
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        text.setCustomValidity(labels.importHint);
        text.reportValidity();
      }
    });
    disclosure.append(button);
  }
  function safeRender() {
    try {
      render();
    } catch {
      preview.textContent = labels.importHint;
    }
  }
  text.addEventListener(
    'input',
    () => {
      text.setCustomValidity('');
      try {
        if (!committing) safeRender();
      } catch {
        preview.textContent = labels.importHint;
      }
    },
    { signal: abort.signal },
  );
  el.append(preview, disclosure);
  render();
  return {
    setDisabled(value: boolean) {
      disabled = value;
      for (const input of el.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement>('button,textarea'))
        input.disabled = value || input.dataset.unavailable === 'true';
    },
    dispose: () => abort.abort(),
    setLabels(next: ArtifactPresentationLabels) {
      labels = next;
      summary.textContent = labels.export;
      hint.textContent = labels.structuredHint;
      safeRender();
    },
    refresh: safeRender,
    el,
    payload,
    get kind() {
      return kind;
    },
  };
}
