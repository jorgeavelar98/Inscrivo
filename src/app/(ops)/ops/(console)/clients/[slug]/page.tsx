import { redirect } from 'next/navigation'

/** A client's section opens on its billing. */
export default async function ClientPage({ params }: PageProps<'/ops/clients/[slug]'>) {
  const { slug } = await params
  redirect(`/ops/clients/${encodeURIComponent(slug)}/billing`)
}
