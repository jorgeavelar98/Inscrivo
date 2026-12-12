import type { ReactNode } from 'react'

/** A wrapping row of filter controls above a table. */
export default function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center gap-2">{children}</div>
}
