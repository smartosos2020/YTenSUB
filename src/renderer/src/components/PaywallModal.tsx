import type { JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { FREE_DAILY_QUOTA } from '../../../shared/entitlement'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'

/**
 * 档位对比文案：以后改权益描述/价格只动这里。
 * 暂不出现真实价格与支付按钮（Phase C 才接支付）。
 */
const PAYWALL_PLANS: { name: string; features: string[] }[] = [
  { name: 'pro', features: ['全部精选视频', '每日更新', '自定义频道订阅', '偏好双端同步'] },
  { name: 'pro+', features: ['pro 全部权益', '精选字幕秒出'] }
]

/** 会员说明弹窗：免费精选额度外的卡片点击时打开；当前只引导去「我的」兑换卡密 */
export default function PaywallModal({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): JSX.Element {
  const navigate = useNavigate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="ui-v2 max-w-[420px]">
        <DialogHeader>
          <DialogTitle>升级解锁全部精选</DialogTitle>
          <DialogDescription>
            免费档每天可看排序前 {FREE_DAILY_QUOTA} 部精选；升级后不限量，并解锁更多权益。
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2.5">
          {PAYWALL_PLANS.map((p) => (
            <div key={p.name} className="rounded-md border border-line bg-hover/60 p-3">
              <div className="mb-2 text-sm font-semibold text-brand">{p.name}</div>
              <ul className="flex flex-col gap-1.5">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-1.5 text-xs text-fg-2">
                    <Check className="mt-px size-3.5 shrink-0 text-ok" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <Button
          className="w-full"
          onClick={() => {
            onOpenChange(false)
            void navigate('/profile')
          }}
        >
          去「我的」兑换卡密
        </Button>
        <p className="text-center text-[11px] text-fg-3">暂支持卡密兑换，在线支付即将上线</p>
      </DialogContent>
    </Dialog>
  )
}
