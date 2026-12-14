import { PageSkeleton } from '@/components/dashboard/PageSkeleton'

/** Answers a tap on a tab at once, under the section's header and tabs, while the tab loads. */
export default function TabLoading() {
  return <PageSkeleton withHeader={false} />
}
