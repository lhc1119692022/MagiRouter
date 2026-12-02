import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { DataTableView } from '../../core/data-table-view'
import { DataTableViewOptions } from '../view-options'

function Fixture() {
  const table = useReactTable({
    data: [{ name: 'Alpha', group: 'a' }],
    columns: [
      { accessorKey: 'name', header: 'Name' },
      { accessorKey: 'group', header: 'Group' },
    ],
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <div>
      <DataTableViewOptions table={table} />
      <DataTableView table={table} />
    </div>
  )
}

it('keeps column visibility in the view menu after headers become sort controls', async () => {
  const user = userEvent.setup()
  render(<Fixture />)

  const header = screen.getByRole('columnheader', { name: 'Group' })
  await user.click(within(header).getByRole('button', { name: 'Group' }))
  expect(
    screen.queryByRole('menuitem', { name: 'Hide' })
  ).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'View' }))
  const groupToggle = await screen.findByRole('menuitemcheckbox', {
    name: 'Group',
  })
  await user.click(groupToggle)

  expect(
    screen.queryByRole('columnheader', { name: 'Group' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('columnheader', { name: 'Name' })).toBeVisible()
})
