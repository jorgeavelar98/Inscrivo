import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Operator', robots: { index: false, follow: false } }

export default function OpsGroupLayout({ children }: { children: React.ReactNode }) {
  return children
}
