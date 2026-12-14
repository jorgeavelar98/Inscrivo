import { PageSkeleton } from '@/components/ui/PageSkeleton'

/** Shown while an operator page's data loads, so tapping a nav link gives immediate feedback. */
export default function OperatorLoading() {
  return <PageSkeleton />
}
