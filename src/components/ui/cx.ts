import { twMerge } from 'tailwind-merge'

/**
 * Joins class names, skipping falsy ones, and resolves Tailwind conflicts so the last class wins:
 * cx('px-4', cond && 'px-2') gives 'px-2'. That is what makes a `className` passed to a shared
 * component reliably override the component's own classes, whatever order the CSS is written in.
 */
export function cx(...classes: (string | false | null | undefined)[]): string {
  return twMerge(classes.filter(Boolean).join(' '))
}
