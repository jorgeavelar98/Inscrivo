export interface FilterPill {
  key: string
  label: string
  count: number
}

/** A row of pill buttons with counts — one active at a time (e.g. All / Prospect / Active). */
export default function FilterPills({
  pills,
  active,
  onSelect,
}: {
  pills: FilterPill[]
  active: string
  onSelect: (key: string) => void
}) {
  return (
    <div className="flex gap-2 flex-wrap">
      {pills.map(({ key, label, count }) => (
        <button
          key={key}
          onClick={() => onSelect(key)}
          className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
            active === key
              ? 'bg-gray-900 text-white'
              : 'bg-white text-gray-600 border border-gray-200 hover:border-gray-400'
          }`}
        >
          {label}{' '}
          <span className="opacity-60">({count})</span>
        </button>
      ))}
    </div>
  )
}
