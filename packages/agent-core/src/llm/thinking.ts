/**
 * Strip a leading `<think>...</think>` block (empty or non-empty) from model
 * output without using regexes. Preserves text untouched if no closed leading
 * thinking block is present.
 */
export function stripThinkingPrefix(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('<think>')) return text;
  const closeIdx = trimmed.indexOf('</think>', '<think>'.length);
  if (closeIdx < 0) return text;
  return trimmed.slice(closeIdx + '</think>'.length).trimStart();
}
