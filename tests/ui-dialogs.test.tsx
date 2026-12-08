// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConfirmDialog } from '../src/renderer/src/components/ui/alert-dialog'

afterEach(cleanup)

describe('ConfirmDialog', () => {
  it('shows title and description, confirm calls onConfirm', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="删除生词「apple」？"
        description="删除后无法恢复"
        confirmLabel="删除"
        danger
        onConfirm={onConfirm}
      />
    )
    expect(screen.getByText('删除生词「apple」？')).toBeTruthy()
    expect(screen.getByText('删除后无法恢复')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('cancel only closes', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <ConfirmDialog open onOpenChange={onOpenChange} title="确定？" confirmLabel="确定" onConfirm={onConfirm} />
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
