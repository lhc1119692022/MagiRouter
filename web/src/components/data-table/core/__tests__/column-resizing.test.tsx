import { fireEvent, render } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { useDataTable } from '../../hooks/use-data-table'
import { DataTableView } from '../data-table-view'

type RowItem = {
  id: number
  name: string
  group: string
}

function ResizableTableFixture({
  enableColumnResizing = true,
}: {
  enableColumnResizing?: boolean
}) {
  const { table } = useDataTable<RowItem>({
    data: [{ id: 1, name: 'DeepSeek', group: 'default' }],
    columns: [
      { accessorKey: 'id', header: 'ID', size: 80, minSize: 64 },
      { accessorKey: 'name', header: 'Name', size: 260, minSize: 160 },
      { accessorKey: 'group', header: 'Group', size: 180, minSize: 100 },
      {
        id: 'actions',
        header: () => 'Actions',
        cell: () => <span>Edit</span>,
        size: 160,
        minSize: 160,
        enableResizing: false,
      },
    ],
    enableColumnResizing,
  })

  return <DataTableView table={table} applyHeaderSize splitHeader />
}

describe('DataTable column resizing', () => {
  test('uses fixed layout with explicit pixel widths and resizes immediately on drag', () => {
    const { container } = render(<ResizableTableFixture />)

    const tableElement = container.querySelector('table') as HTMLTableElement
    const cols = [...container.querySelectorAll('col')] as HTMLElement[]
    const headers = [...container.querySelectorAll('th')] as HTMLElement[]
    const cells = [...container.querySelectorAll('td')] as HTMLElement[]
    const resizers = [
      ...container.querySelectorAll('[data-column-resizer]'),
    ] as HTMLElement[]

    expect(tableElement.style.tableLayout).toBe('fixed')
    expect(tableElement.style.width).toBe('680px')
    expect(tableElement.style.minWidth).toBe('100%')
    expect(cols.map((col) => col.style.width)).toEqual([
      '80px',
      '260px',
      '180px',
      '160px',
    ])
    expect(
      headers.every((th) => th.className.includes('overflow-hidden'))
    ).toBe(true)
    expect(cells.every((td) => td.className.includes('overflow-hidden'))).toBe(
      true
    )
    expect(resizers).toHaveLength(3)

    fireEvent.mouseDown(resizers[1], { clientX: 340 })
    fireEvent.mouseMove(document, { clientX: 410 })

    expect(cols[1].style.width).toBe('330px')
    expect(headers[1].style.width).toBe('330px')
    expect(tableElement.style.width).toBe('750px')

    fireEvent.mouseMove(document, { clientX: 100 })
    fireEvent.mouseUp(document, { clientX: 100 })

    expect(cols[1].style.width).toBe('160px')
    expect(headers[1].style.width).toBe('160px')
    expect(tableElement.style.width).toBe('580px')
  })

  test('supports keyboard resizing within column bounds', () => {
    const { container } = render(<ResizableTableFixture />)

    const cols = [...container.querySelectorAll('col')] as HTMLElement[]
    const resizers = [
      ...container.querySelectorAll('[data-column-resizer]'),
    ] as HTMLElement[]

    fireEvent.keyDown(resizers[0], { key: 'ArrowRight', shiftKey: true })
    expect(cols[0].style.width).toBe('130px')

    fireEvent.keyDown(resizers[0], { key: 'ArrowLeft', shiftKey: true })
    fireEvent.keyDown(resizers[0], { key: 'ArrowLeft', shiftKey: true })
    expect(cols[0].style.width).toBe('64px')
  })

  test('preserves auto table layout and content-sized actions when resizing is disabled', () => {
    const { container } = render(
      <ResizableTableFixture enableColumnResizing={false} />
    )

    const tableElement = container.querySelector('table') as HTMLTableElement
    const cols = [...container.querySelectorAll('col')] as HTMLElement[]

    expect(tableElement.style.tableLayout).toBe('auto')
    expect(cols.at(-1)?.style.width).toBe('1%')
    expect(container.querySelectorAll('[data-column-resizer]')).toHaveLength(0)
  })
})
