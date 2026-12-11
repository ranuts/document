import { View } from '@alixex/ranview';
import { renderSearchText } from './search-highlight';
import { safeSourceUri, sourceExcerpt } from '../references/reference-search';
export { safeSourceUri, sourceMatches } from '../references/reference-search';
export function sourcePreview(
  source: { title: string; text: string; uri?: string; truncated?: boolean },
  label: string,
  query = '',
  truncatedLabel = '…',
): HTMLElement {
  const summary = View('summary').build();
  query = query.replace(/\s+/gu, ' ').trim().toLocaleLowerCase();
  renderSearchText(summary, source.title, query);
  const window = sourceExcerpt(source.text, query);
  const excerpt = View('pre').build();
  const details = View('details')
    .class('agent-source-preview')
    .children(summary, excerpt)
    .build() as HTMLDetailsElement;
  details.addEventListener('toggle', () => {
    if (details.open) renderSearchText(excerpt, window.text, query);
  });
  if (window.partial || source.truncated) {
    details.append(View('small').text(truncatedLabel).build());
  }
  const uri = safeSourceUri(source.uri);
  if (uri) {
    details.append(
      View('a').attr('href', uri).attr('target', '_blank').attr('rel', 'noopener noreferrer').text(label).build(),
    );
  }
  return details;
}
