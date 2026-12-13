/** Small list helpers shared by editors. Pure (arrays.test.ts). */

/** `list` with the item at `index` moved one place up or down; unchanged at either end. */
export function moveItem<T>(list: T[], index: number, direction: -1 | 1): T[] {
  const to = index + direction
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list
  const next = list.slice()
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}
