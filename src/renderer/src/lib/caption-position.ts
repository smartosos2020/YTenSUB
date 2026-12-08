import type { CSSProperties } from 'react'
import type { CaptionPosition } from '../../../shared/types'

export const POS_X_RANGE = [0.05, 0.95] as const
export const POS_Y_RANGE = [0.1, 1] as const

const clamp = (v: number, [lo, hi]: readonly [number, number]): number => Math.min(hi, Math.max(lo, v))

export function clampCaptionPosition(p: CaptionPosition): CaptionPosition {
  return { x: clamp(p.x, POS_X_RANGE), y: clamp(p.y, POS_Y_RANGE) }
}

/** 设置里读出的值：不是 [0,1] 内的有限数 → null；否则夹进可用范围 */
export function normalizeCaptionPosition(raw: unknown): CaptionPosition | null {
  if (!raw || typeof raw !== 'object') return null
  const { x, y } = raw as { x?: unknown; y?: unknown }
  if (typeof x !== 'number' || typeof y !== 'number') return null
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  if (x < 0 || x > 1 || y < 0 || y > 1) return null
  return clampCaptionPosition({ x, y })
}

export function positionFromDrag(
  start: CaptionPosition,
  dx: number,
  dy: number,
  box: { width: number; height: number }
): CaptionPosition {
  return clampCaptionPosition({
    x: start.x + (box.width > 0 ? dx / box.width : 0),
    y: start.y + (box.height > 0 ? dy / box.height : 0)
  })
}

/** null 沿用默认样式（水平居中、bottom 72px） */
export function anchorStyle(p: CaptionPosition | null): CSSProperties | undefined {
  if (!p) return undefined
  return {
    left: `${p.x * 100}%`,
    top: `${p.y * 100}%`,
    bottom: 'auto',
    right: 'auto',
    transform: 'translate(-50%, -100%)'
  }
}
