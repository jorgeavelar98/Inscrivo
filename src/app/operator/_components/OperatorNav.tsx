'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

/** Operator sections. Add a page here and it gets a tab. */
const TABS = [
  { href: '/operator', label: 'Clients' },
  { href: '/operator/leads', label: 'Leads' },
]

/** Page title plus the tabs between operator sections. */
export default function OperatorNav() {
  const pathname = usePathname()

  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-4">Operator Dashboard</h1>
      <nav className="flex gap-6 border-b border-gray-200">
        {TABS.map(({ href, label }) => {
          const active = pathname === href
          return (
            <Link
              key={href}
              href={href}
              className={`pb-2 -mb-px text-sm font-medium border-b-2 transition-colors ${
                active
                  ? 'border-gray-900 text-gray-900'
                  : 'border-transparent text-gray-500 hover:text-gray-900'
              }`}
            >
              {label}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
