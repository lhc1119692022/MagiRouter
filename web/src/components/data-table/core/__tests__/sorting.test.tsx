import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { useDataTable } from '../../hooks/use-data-table'
import { DataTableView } from '../data-table-view'

const rows = [
  { name: 'Beta', group: 'b' },
  { name: 'Alpha', group: 'a' },
]

function Fixture() {
  const table = useReactTable({
    data: rows,
    columns: [
      { accessorKey: 'name', header: 'Name' },
      { accessorKey: 'group', header: 'Group' },
    ],
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  return <DataTableView table={table} />
}

it('sorts directly from the column header and exposes the active direction', async () => {
  const user = userEvent.setup()
  render(<Fixture />)

  const header = screen.getByRole('columnheader', { name: 'Name' })
  const sortButton = within(header).getByRole('button', { name: 'Name' })
  const firstDataRow = () => screen.getAllByRole('row')[1]

  expect(header).toHaveAttribute('aria-sort', 'none')
  expect(sortButton).toHaveAttribute('aria-pressed', 'false')
  expect(firstDataRow()).toHaveTextContent('Beta')

  await user.click(sortButton)
  expect(header).toHaveAttribute('aria-sort', 'ascending')
  expect(sortButton).toHaveAttribute('aria-pressed', 'true')
  expect(firstDataRow()).toHaveTextContent('Alpha')

  await user.click(sortButton)
  expect(header).toHaveAttribute('aria-sort', 'descending')
  expect(firstDataRow()).toHaveTextContent('Beta')

  await user.click(sortButton)
  expect(header).toHaveAttribute('aria-sort', 'none')
  expect(sortButton).toHaveAttribute('aria-pressed', 'false')
  expect(firstDataRow()).toHaveTextContent('Beta')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('menuitem', { name: 'Hide' })
  ).not.toBeInTheDocument()
})

function NonRemovableFixture() {
  const { table } = useDataTable({
    data: [
      { name: 'Beta', score: 10 },
      { name: 'Alpha', score: 30 },
    ],
    columns: [
      {
        id: 'identity',
        columns: [
          { accessorKey: 'name', header: 'Name', enableSorting: false },
        ],
      },
      {
        id: 'metrics',
        header: 'Metrics',
        columns: [
          { accessorKey: 'score', header: 'Score', sortDescFirst: true },
        ],
      },
    ],
    enableSortingRemoval: false,
  })

  return <DataTableView table={table} />
}

it('supports non-removable sortDescFirst columns and omits aria-sort on non-sortable or placeholder headers', async () => {
  const user = userEvent.setup()
  render(<NonRemovableFixture />)

  const columnHeaders = screen.getAllByRole('columnheader')
  expect(columnHeaders[0]).not.toHaveAttribute('aria-sort')
  expect(
    screen.getByRole('columnheader', { name: 'Name' })
  ).not.toHaveAttribute('aria-sort')

  const scoreHeader = screen.getByRole('columnheader', { name: 'Score' })
  const scoreButton = within(scoreHeader).getByRole('button', { name: 'Score' })
  const firstDataRow = () => screen.getAllByRole('row')[2]

  await user.click(scoreButton)
  expect(scoreHeader).toHaveAttribute('aria-sort', 'descending')
  expect(firstDataRow()).toHaveTextContent('Alpha')

  await user.click(scoreButton)
  expect(scoreHeader).toHaveAttribute('aria-sort', 'ascending')
  expect(firstDataRow()).toHaveTextContent('Beta')

  await user.click(scoreButton)
  expect(scoreHeader).toHaveAttribute('aria-sort', 'descending')
  expect(firstDataRow()).toHaveTextContent('Alpha')
})

function UnsortedModelFixture() {
  const { table } = useDataTable({
    data: rows,
    columns: [{ accessorKey: 'name', header: 'Name' }],
    withSortedRowModel: false,
  })

  return <DataTableView table={table} />
}

it('does not render clickable sort headers when sorted row model is disabled without manual sorting', () => {
  render(<UnsortedModelFixture />)

  const header = screen.getByRole('columnheader', { name: 'Name' })
  expect(header).not.toHaveAttribute('aria-sort')
  expect(
    within(header).queryByRole('button', { name: 'Name' })
  ).not.toBeInTheDocument()
})
