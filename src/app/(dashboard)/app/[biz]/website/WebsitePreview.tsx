'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { brandCssVars } from '@/lib/branding/css'
import { applySiteDraft, type PreviewMessage, type SiteDraft } from '@/lib/site/preview'
import { useMessages } from '@/lib/i18n/provider'
import { Icon } from '@/components/ui/Icon'
import { useActiveTab } from '@/components/dashboard/SectionTabs'
import { useMediaQuery } from '@/components/ui/useMediaQuery'
import type { SiteData } from '@/components/site/pages'
import { WEBSITE_TABS } from './tabs'

type Message = PreviewMessage<SiteData>

const PreviewContext = createContext<{ setDraft: (draft: SiteDraft | null) => void; setPage: (path: string) => void } | null>(null)

/**
 * For a Website tab's editor: show its unsaved `draft` in the phone preview, and open `page` (the
 * site page it edits most) when the tab opens. The draft is dropped when the tab closes.
 */
export function usePreviewDraft(draft: SiteDraft, page: string) {
  const preview = useContext(PreviewContext)
  const json = JSON.stringify(draft)
  useEffect(() => preview?.setDraft(JSON.parse(json) as SiteDraft), [preview, json])
  useEffect(() => () => preview?.setDraft(null), [preview])
  useEffect(() => preview?.setPage(page), [preview, page])
}

/** Wide enough for the phone to sit beside the editor (Tailwind's xl) */
const SIDE_BY_SIDE = '(min-width: 80rem)'

/**
 * The Website tabs' frame: the open tab beside a phone showing the site with its unsaved edits.
 * Desktop only: on smaller screens the phone (and its iframe) isn't mounted at all, and a note
 * points to the Preview site button, which opens the real site. Only on the tabs that edit the
 * site (WEBSITE_TABS `preview`): decided here, from the current or tapped URL, because the layout
 * above doesn't re-render when a tab changes.
 */
export function WebsitePreview({ site, children }: { site: SiteData; children: ReactNode }) {
  const m = useMessages()
  const tab = useActiveTab(`/${site.business.slug}/website`, WEBSITE_TABS)
  const wide = useMediaQuery(SIDE_BY_SIDE)
  const [draft, setDraft] = useState<SiteDraft | null>(null)
  const [page, setPage] = useState('/')
  const api = useMemo(() => ({ setDraft, setPage }), [])
  const data = useMemo(() => ({ ...site, business: applySiteDraft(site.business, draft) }), [site, draft])

  if (tab && !tab.preview) return <>{children}</>
  return (
    <PreviewContext.Provider value={api}>
      {/* CSS decides the note's visibility, so it doesn't flash on desktop before the query runs */}
      <p className="mb-6 flex items-start gap-2 rounded-xl bg-neutral-soft px-4 py-3 text-sm text-muted xl:hidden">
        <Icon name="external" className="mt-0.5 h-4 w-4 shrink-0" />
        {m.website.previewDesktopOnly}
      </p>
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">{children}</div>
        {wide && (
          <div className="sticky top-10 self-start">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{m.website.livePreview}</p>
            <Phone data={data} page={page} title={m.website.livePreview} />
          </div>
        )}
      </div>
    </PreviewContext.Provider>
  )
}

function Phone({ data, page, title }: { data: SiteData; page: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const latest = useRef({ data, page })
  useEffect(() => {
    latest.current = { data, page }
  })
  const post = useCallback((message: Message) => frame.current?.contentWindow?.postMessage(message, window.location.origin), [])

  useEffect(() => post({ type: 'site-preview:data', data }), [post, data])
  useEffect(() => post({ type: 'site-preview:open', path: page }), [post, page])
  // The frame says when it's ready (first load, or reloaded): send it everything
  useEffect(() => {
    function onMessage(e: MessageEvent<Message>) {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow || e.data?.type !== 'site-preview:ready') return
      post({ type: 'site-preview:data', data: latest.current.data })
      post({ type: 'site-preview:open', path: latest.current.page })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [post])

  return (
    // Phone proportions (9:19.5) at the column's width, shrunk to fit the window when it is shorter
    <div className="mx-auto aspect-[9/19.5] w-[min(100%,calc((100dvh_-_6rem)*9/19.5))] rounded-[2.75rem] bg-primary p-2.5 shadow-2xl ring-1 ring-primary-light">
      <div style={brandCssVars(data.business.brand) as CSSProperties} className="flex h-full flex-col overflow-hidden rounded-[2.25rem] bg-site-bg text-site-text">
        {/* Status bar and camera */}
        <div aria-hidden="true" className="relative flex h-9 shrink-0 items-center justify-between px-7 text-xs font-semibold">
          <span>9:41</span>
          <span className="absolute left-1/2 top-2 h-5 w-20 -translate-x-1/2 rounded-full bg-primary" />
          <span className="h-2.5 w-4 rounded-[3px] border border-current p-px"><span className="block h-full w-2/3 rounded-[1px] bg-current" /></span>
        </div>
        <iframe ref={frame} src="/_preview" title={title} className="min-h-0 w-full flex-1 border-0" />
      </div>
    </div>
  )
}
