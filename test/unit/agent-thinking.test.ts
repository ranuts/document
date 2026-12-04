import { describe, expect, it } from 'vitest';
import { stripThinkingPrefix } from '@ranuts/agent-core/llm/thinking';

describe('stripThinkingPrefix', () => {
  it('strips empty and non-empty leading <think> blocks without regexes', () => {
    expect(stripThinkingPrefix('<think></think>{"ok":true}')).toBe('{"ok":true}');
    expect(stripThinkingPrefix('  \n<think>reasoning\nmulti-line</think>\n  {"ok":true}')).toBe('{"ok":true}');
  });

  it('leaves text untouched when there is no closed leading <think> block', () => {
    expect(stripThinkingPrefix('{"ok":true}')).toBe('{"ok":true}');
    expect(stripThinkingPrefix('<think>unclosed')).toBe('<think>unclosed');
  });
});
