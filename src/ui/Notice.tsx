import type { ReactNode } from 'react'

/** Stands in for the whole page when there is no project to show. */
export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="notice">
      <h1>{title}</h1>
      {children && <div>{children}</div>}
    </main>
  )
}
