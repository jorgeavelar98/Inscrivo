'use client'

import { useMessages } from '@/lib/i18n/provider'
import { NotFoundView } from '@/components/site/pages'

export default function TenantNotFound() {
  return <NotFoundView m={useMessages()} />
}
