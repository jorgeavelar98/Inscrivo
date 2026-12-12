import type { ComponentProps, ReactNode } from 'react'
import { Card } from '@/components/ui/Card'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'

/**
 * One column of a DataTable: its header and how to draw its cell, declared once so the header, the
 * cells and the phone labels can't drift apart. `State` is whatever the table's `useRow` hook
 * returns for the row (see DataTable), e.g. the optimistic row and a save function.
 */
export type Column<Row, State = undefined> = {
  key: string
  /** The column's name: the table header on desktop, the label beside the value on phones */
  header: string
  /** The column that names the row (normally the first): on phones it's a heading, with no label */
  isTitle?: boolean
  /** Set false to leave the column out, e.g. one that only applies when there's something to show */
  show?: boolean
  /** Classes for the column's cells. Width classes should be `md:`-prefixed, see Td. */
  className?: string
  /** Extra classes for the header cell only */
  headerClassName?: string
  cell: (row: Row, state: State) => ReactNode
}

const noRowState = () => undefined

/**
 * The operator pages' table card, built from a list of `columns` and the `rows` to show (or
 * `emptyMessage` when there are none). Header, cells and phone labels all come from the columns,
 * so adding a column is one entry. `dimmed` fades the table while new data loads.
 *
 * Rows that can be edited in place pass `useRow`: a hook called once per row (inside the row's own
 * component, so it's a normal hook call) whose result is handed to every cell as `state`.
 *
 *   <DataTable columns={COLUMNS} rows={leads} rowKey={(l) => l.place_id} useRow={useLeadRow} … />
 *
 * Below `md` there is no room for columns, so each row becomes a stacked list instead: the header
 * row is hidden and each cell shows its column's `header` beside its value.
 */
export default function DataTable<Row, State = undefined>({
  columns,
  rows,
  rowKey,
  useRow,
  emptyMessage,
  dimmed = false,
}: {
  columns: Column<Row, State>[]
  rows: Row[]
  rowKey: (row: Row) => string
  useRow?: (row: Row) => State
  emptyMessage: string
  dimmed?: boolean
}) {
  const visible = columns.filter((c) => c.show !== false)
  const useRowState = (useRow ?? noRowState) as (row: Row) => State

  return (
    <Card className={cx('overflow-hidden transition-opacity', dimmed && 'opacity-60')}>
      <div className="overflow-x-auto" aria-busy={dimmed}>
        <table className="w-full text-left text-sm max-md:block">
          <thead className="border-b border-border bg-surface max-md:hidden">
            <tr>
              {visible.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={cx(
                    'px-4 py-3 text-xs font-semibold uppercase tracking-wider whitespace-nowrap text-muted',
                    col.headerClassName,
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border max-md:block">
            {rows.length === 0 ? (
              <tr className="max-md:block">
                <td colSpan={visible.length} className="px-4 py-16 text-center max-md:block">
                  <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-muted">
                    <Icon name="inbox" className="h-6 w-6" />
                  </span>
                  <p className="text-sm text-muted">{emptyMessage}</p>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <DataTableRow key={rowKey(row)} row={row} columns={visible} useRowState={useRowState} />
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/** One row: runs the table's per-row hook, then draws a cell for each column. */
function DataTableRow<Row, State>({
  row,
  columns,
  useRowState,
}: {
  row: Row
  columns: Column<Row, State>[]
  useRowState: (row: Row) => State
}) {
  const state = useRowState(row)
  return (
    <Tr>
      {columns.map((col) => (
        <Td key={col.key} label={col.isTitle ? undefined : col.header} className={col.className}>
          {col.cell(row, state)}
        </Td>
      ))}
    </Tr>
  )
}

/** A table row with the standard hover; a block of stacked cells on phones. */
function Tr({ className, ...props }: ComponentProps<'tr'>) {
  return <tr className={cx('align-top transition-colors hover:bg-surface/60 max-md:block max-md:py-3', className)} {...props} />
}

/**
 * A table cell with the standard padding. `label` is the column's name, shown beside the value
 * when the table is a stacked list on phones (see DataTable). Width classes meant for the table
 * layout should be `md:`-prefixed so they don't apply to the stacked one.
 */
function Td({ label, className, children, ...props }: ComponentProps<'td'> & { label?: string }) {
  return (
    <td
      data-label={label}
      className={cx(
        'px-4 py-3.5 max-md:block max-md:py-1',
        label &&
          'max-md:flex max-md:items-start max-md:gap-3 max-md:before:w-24 max-md:before:shrink-0 max-md:before:pt-0.5 max-md:before:text-xs max-md:before:font-semibold max-md:before:uppercase max-md:before:tracking-wider max-md:before:text-muted max-md:before:content-[attr(data-label)]',
        className,
      )}
      {...props}
    >
      {/* Groups a cell's children so they sit together beside the label; invisible to the table layout */}
      <div className="min-w-0 flex-1 md:contents">{children}</div>
    </td>
  )
}

/** The placeholder for an empty value in a cell. */
export function EmptyValue() {
  return <span className="text-muted/50">—</span>
}
