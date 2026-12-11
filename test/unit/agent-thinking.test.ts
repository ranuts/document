// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { stripEmptyThinkingPrefix, stripThinkingPrefix } from '@ranuts/agent-core/llm/thinking';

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

describe('stripEmptyThinkingPrefix', () => {
  it('strips only empty leading <think> markers and preserves non-empty thoughts', () => {
    expect(stripEmptyThinkingPrefix('  <think> \n </think>  {"ok":true}')).toBe('{"ok":true}');
    expect(stripEmptyThinkingPrefix('<think>reasoning</think>{"ok":true}')).toBe('<think>reasoning</think>{"ok":true}');
  });
});
