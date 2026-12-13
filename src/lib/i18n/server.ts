import 'server-only'
import { cookies, headers } from 'next/headers'
import { isLocale, LOCALE_COOKIE, localeFromLanguage, type Locale } from './locale'
import { messages, type Messages } from './messages'

/** The visitor's locale: their saved choice, else their browser's language. */
export async function getLocale(): Promise<Locale> {
  const saved = (await cookies()).get(LOCALE_COOKIE)?.value
  if (isLocale(saved)) return saved
  return localeFromLanguage((await headers()).get('accept-language'))
}

/** Platform UI strings for server components: const m = await getMessages(). */
export async function getMessages(): Promise<Messages> {
  return messages[await getLocale()]
}
