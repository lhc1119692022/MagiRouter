/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { Column, SortDirection } from '@tanstack/react-table'
import {
  ArrowDown as ArrowDownIcon,
  ArrowUp as ArrowUpIcon,
  ArrowUpDown as CaretSortIcon,
} from 'lucide-react'
import type { MouseEventHandler, ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type DataTableColumnHeaderProps<TData, TValue> =
  React.HTMLAttributes<HTMLDivElement> & {
    column: Column<TData, TValue>
    title: ReactNode
  }

type SortableColumnHeaderProps = {
  title: ReactNode
  direction: false | SortDirection
  onClick: MouseEventHandler<HTMLButtonElement>
  className?: string
}

export function SortableColumnHeader({
  title,
  direction,
  onClick,
  className,
}: SortableColumnHeaderProps) {
  let icon = (
    <CaretSortIcon
      aria-hidden='true'
      className='text-muted-foreground/60 size-3.5 shrink-0'
    />
  )
  if (direction === 'desc') {
    icon = <ArrowDownIcon aria-hidden='true' className='size-3.5 shrink-0' />
  } else if (direction === 'asc') {
    icon = <ArrowUpIcon aria-hidden='true' className='size-3.5 shrink-0' />
  }

  return (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      className={cn('-mx-2 h-7 gap-1 px-2 font-medium', className)}
      aria-pressed={direction !== false}
      onClick={onClick}
    >
      <span>{title}</span>
      {icon}
    </Button>
  )
}

export function DataTableColumnHeader<TData, TValue>({
  column,
  title,
  className,
}: DataTableColumnHeaderProps<TData, TValue>) {
  if (!column.getCanSort()) {
    return <div className={cn(className)}>{title}</div>
  }

  return (
    <div className={cn('flex items-center', className)}>
      <SortableColumnHeader
        title={title}
        direction={column.getIsSorted()}
        onClick={() => column.toggleSorting()}
      />
    </div>
  )
}
