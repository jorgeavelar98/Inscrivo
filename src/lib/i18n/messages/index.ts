import type { Locale } from '../locale'
import { en } from './en'
import { es } from './es'

/** Same keys as `en`, any string values: what `es` (and any future locale) must provide. */
type Widen<T> = T extends string ? string : T extends readonly (infer U)[] ? readonly Widen<U>[] : { [K in keyof T]: Widen<T[K]> }
export type Messages = Widen<typeof en>

export const messages: Record<Locale, Messages> = { en, es }
