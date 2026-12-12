/**
 * The operator pages' table card: header row from `columns`, then the rows passed as children, or
 * `emptyMessage` across every column when there are none. `dimmed` fades it while new data loads.
 */
export default function DataTable({
  columns,
  rowCount,
  emptyMessage,
  dimmed = false,
  children,
}: {
  columns: string[]
  rowCount: number
  emptyMessage: string
  dimmed?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={`bg-white rounded-lg shadow overflow-x-auto transition-opacity ${dimmed ? 'opacity-60' : ''}`}>
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-gray-200">
            {columns.map((col) => (
              <th
                key={col}
                className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap"
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowCount === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-gray-400">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  )
}
