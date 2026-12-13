'use client'

import { Fragment, useCallback, useEffect, useState, type MouseEvent } from 'react'
import { googleFontsUrl } from '@/lib/branding/css'
import { catalogPhotos } from '@/lib/catalog/present'
import { hasAboutPage, hasGalleryPage } from '@/lib/site/nav'
import { previewLinkAction, previewPage, type PreviewMessage } from '@/lib/site/preview'
import type { Messages } from '@/lib/i18n/messages'
import { useTranslation } from '@/lib/i18n/provider'
import { ItemDetail } from '@/components/site/catalog'
import { SitePreviewContext } from '@/components/site/SiteLink'
import { AboutView, BookView, CatalogListView, ContactView, GalleryView, HomeView, NotFoundView, SiteShell, type SiteData } from '@/components/site/pages'

type Message = PreviewMessage<SiteData>

/**
 * The inside of the Website tabs' phone preview, loaded in an iframe so the site gets a phone-sized
 * viewport (its breakpoints, 70vh hero and sticky header behave as on a phone). The tabs send the
 * site data, unsaved edits included, and which page to open; links clicked here open the site's
 * other pages in place.
 */
export function SitePreviewFrame() {
  const { m, locale } = useTranslation()
  const [data, setData] = useState<SiteData | null>(null)
  // `byTabs`: opened by the editor rather than a click, so a page that doesn't exist yet (an empty
  // gallery) shows the home page instead of "not found"
  const [at, setAt] = useState({ path: '/', byTabs: true })

  const open = useCallback((path: string, byTabs: boolean) => {
    setAt({ path, byTabs })
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    document.documentElement.classList.add('scrollbar-hide')
    function onMessage(e: MessageEvent<Message>) {
      if (e.origin !== window.location.origin || e.source !== window.parent) return
      if (e.data?.type === 'site-preview:data') setData(e.data.data)
      else if (e.data?.type === 'site-preview:open') open(e.data.path, true)
    }
    window.addEventListener('message', onMessage)
    window.parent.postMessage({ type: 'site-preview:ready' } satisfies Message, window.location.origin)
    return () => window.removeEventListener('message', onMessage)
  }, [open])

  function onClickCapture(e: MouseEvent) {
    const href = (e.target as Element).closest('a[href]')?.getAttribute('href')
    if (!href) return
    const action = previewLinkAction(href)
    if (action === 'scroll') return
    e.preventDefault()
    if (action === 'page') open(href, false)
    else if (action === 'web') window.open(href, '_blank', 'noopener,noreferrer')
  }

  if (!data) return null
  const path = at.path.split(/[?#]/)[0]
  const page = sitePage(data, at.path, m, locale) ?? (at.byTabs ? sitePage(data, '/', m, locale) : <NotFoundView m={m} />)
  return (
    <SitePreviewContext.Provider value={{ path }}>
      <div onClickCapture={onClickCapture} className="flex min-h-full flex-1 flex-col">
        <link rel="stylesheet" href={googleFontsUrl(data.business.brand)} />
        <SiteShell business={data.business} catalog={data.catalog} m={m}>
          <Fragment key={at.path}>{page}</Fragment>
        </SiteShell>
      </div>
    </SitePreviewContext.Provider>
  )
}

/** The page at `href`, or null where the real site would answer "not found". */
function sitePage({ business, catalog, hours, closures }: SiteData, href: string, m: Messages, locale: string) {
  const target = previewPage(href)
  switch (target.page) {
    case 'home':
      return <HomeView business={business} catalog={catalog} hours={hours} closures={closures} m={m} locale={locale} />
    case 'catalog':
      return catalog.sections.length ? <CatalogListView business={business} catalog={catalog} m={m} locale={locale} /> : null
    case 'item': {
      const item = catalog.items.find((i) => i.slug === target.slug)
      return item ? <ItemDetail item={item} kind={catalog.kind} m={m} locale={locale} /> : null
    }
    case 'about':
      return hasAboutPage(business) ? <AboutView business={business} m={m} /> : null
    case 'gallery': {
      const fromCatalog = business.site.galleryShowsCatalogPhotos ? catalogPhotos(catalog.sections) : []
      return hasGalleryPage(business, fromCatalog.length) ? <GalleryView business={business} fromCatalog={fromCatalog} m={m} /> : null
    }
    case 'contact':
      return <ContactView business={business} hours={hours} closures={closures} m={m} locale={locale} />
    case 'book':
      return <BookView business={business} item={catalog.items.find((i) => i.slug === target.item)} m={m} locale={locale} />
    case 'notFound':
      return null
  }
}
