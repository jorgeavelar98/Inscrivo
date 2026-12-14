import { SOCIAL_LABELS, type SiteContent, type SocialPlatform } from '@/lib/site/schema'
import { cx } from '@/components/ui/cx'

/** Brand glyphs as simple paths (24px viewBox). */
const PATHS: Record<SocialPlatform, string> = {
  instagram: 'M12 2.2c3.2 0 3.6 0 4.8.1 3.3.1 4.8 1.7 4.9 4.9.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 3.2-1.7 4.8-4.9 4.9-1.3.1-1.6.1-4.8.1s-3.6 0-4.8-.1c-3.3-.1-4.8-1.7-4.9-4.9C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8C2.4 3.9 3.9 2.4 7.2 2.3 8.4 2.2 8.8 2.2 12 2.2ZM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 8.2a3.2 3.2 0 1 1 0-6.4 3.2 3.2 0 0 1 0 6.4ZM17.3 5.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Z',
  facebook: 'M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12Z',
  tiktok: 'M19.6 6.7a4.8 4.8 0 0 1-3.8-4.2V2h-3.4v13.7a2.9 2.9 0 1 1-2-2.8V9.4a6.3 6.3 0 1 0 5.4 6.3V8.7a8.2 8.2 0 0 0 4.8 1.5V6.8l-1-.1Z',
  yelp: 'M12.3 2.3c-.3-.5-1-.6-1.5-.4L6.1 3.5c-.6.2-.9.8-.7 1.4l4.4 9.4c.5 1 2 .7 2-.4l.5-11.1v-.5ZM10 16.6l-5 2.4c-.6.3-.7 1-.3 1.5l1.8 2.4c.4.5 1.1.5 1.5 0l2.9-4.7c.5-.9-.4-1.9-.9-1.6ZM13.8 15.3l2.4 4.9c.3.6 1 .7 1.5.3l2.3-1.9c.5-.4.4-1.1-.1-1.5l-4.6-3.1c-.9-.6-1.9.4-1.5 1.3ZM14.3 12.5l5.4-1.3c.6-.2.9-.8.6-1.4l-1.4-2.7c-.3-.5-1-.7-1.5-.3l-4.4 3.4c-.8.6-.2 1.9.8 1.6Z',
  google: 'M21.8 10.2H12v3.9h5.6c-.5 2.6-2.8 4-5.6 4a6.1 6.1 0 0 1 0-12.2c1.5 0 2.9.6 3.9 1.5l2.9-2.9A10 10 0 1 0 12 22c5.8 0 9.9-4.1 9.9-9.9 0-.6-.1-1.3-.1-1.9Z',
  whatsapp: 'M17.5 14.4c-.3-.1-1.8-.9-2-1-.3-.1-.5-.1-.7.1-.2.3-.8 1-.9 1.2-.2.2-.3.2-.6.1a8.2 8.2 0 0 1-4-3.5c-.3-.5.3-.5.9-1.6.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5 1.9.8 2.6.9 3.6.7.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.2-.3-.3-.6-.4ZM12 21.8a9.8 9.8 0 0 1-5-1.4l-.4-.2-3.7 1 1-3.6-.2-.4A9.8 9.8 0 1 1 12 21.8Zm8.4-18.2A11.8 11.8 0 0 0 1.7 17.8L0 24l6.3-1.7A11.8 11.8 0 0 0 24 12a11.7 11.7 0 0 0-3.6-8.4Z',
  linktree: 'M13.6 7.4 17.5 3.4l2.3 2.3-4.1 4h5.8V13h-5.9l4.2 4.1-2.3 2.2L12 13.8l-5.5 5.5-2.3-2.2L8.4 13H2.5V9.7h5.8l-4.1-4 2.3-2.3 3.9 4V1.8h3.2v5.6ZM10.4 16.4h3.2V22h-3.2v-5.6Z',
  website: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-3a15.6 15.6 0 0 0-1.3-3.6A8 8 0 0 1 18.9 8ZM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.4 1.1-2.8 1.9-4ZM4.3 14a8.2 8.2 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4H4.3Zm.8 2h3a15.6 15.6 0 0 0 1.3 3.6A8 8 0 0 1 5.1 16Zm3-8h-3a8 8 0 0 1 4.3-3.6C8.8 5.6 8.4 6.8 8.1 8ZM12 20c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.4-1.1 2.8-1.9 4Zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4Zm.3 5.6c.6-1.1 1-2.3 1.3-3.6h3a8 8 0 0 1-4.3 3.6Zm1.7-5.6a16.5 16.5 0 0 0 0-4h3.4a8.2 8.2 0 0 1 0 4h-3.4Z',
}

export function SocialIcons({ social, className }: { social: SiteContent['social']; className?: string }) {
  const entries = (Object.entries(social) as [SocialPlatform, string][]).filter(([, url]) => url)
  if (!entries.length) return null
  return (
    <ul className={cx('flex flex-wrap gap-2', className)}>
      {entries.map(([platform, url]) => (
        <li key={platform}>
          <a href={url} target="_blank" rel="noreferrer" aria-label={SOCIAL_LABELS[platform]}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-site-bg text-site-text ring-1 ring-site-border transition hover:bg-brand hover:text-brand-contrast">
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="currentColor" aria-hidden="true"><path d={PATHS[platform]} /></svg>
          </a>
        </li>
      ))}
    </ul>
  )
}
