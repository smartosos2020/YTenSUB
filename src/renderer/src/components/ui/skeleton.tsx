import * as React from 'react'
import { cn } from '@renderer/lib/utils'

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden
      className={cn('animate-pulse rounded-sm bg-hover-2 motion-reduce:animate-none', className)}
      {...props}
    />
  )
}

export { Skeleton }
