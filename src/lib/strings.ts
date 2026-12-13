/**
 * An optional text field's value: null when blank, else the text as typed. It isn't trimmed,
 * because forms call it on every keystroke and trimming would eat the space before the next word;
 * trim values that can't hold spaces (URLs) before passing them in.
 */
export function orNull(value: string): string | null {
  return value.trim() === '' ? null : value
}
