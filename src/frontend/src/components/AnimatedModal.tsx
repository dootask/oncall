import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useBackLayer } from '@/lib/back-intercept'
import { holdDrawerCapsule } from '@/lib/host-layout'

/**
 * 轻量进出场动画生命周期 Hook：
 * - open=true 时立即挂载，并在下一帧切为 visible=true 触发进场过渡
 * - open=false 时先切 visible=false 触发离场过渡，延时 exitMs 后卸载
 */
export function useAnimatedPresence(
  open: boolean,
  exitMs = 200,
): { mounted: boolean; visible: boolean } {
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (open) {
      setMounted(true)
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setVisible(true)
        })
      })
      return () => {
        cancelAnimationFrame(raf1)
        if (raf2) cancelAnimationFrame(raf2)
      }
    }

    setVisible(false)
    const timer = window.setTimeout(() => {
      setMounted(false)
    }, exitMs)
    return () => {
      window.clearTimeout(timer)
    }
  }, [open, exitMs])

  return { mounted, visible }
}

interface AnimatedModalProps {
  open: boolean
  onClose: () => void
  variant?: 'modal' | 'drawer'
  maxWidthClass?: string
  children: ReactNode
}

export function AnimatedModal({
  open,
  onClose,
  variant = 'modal',
  maxWidthClass = 'max-w-lg',
  children,
}: AnimatedModalProps) {
  const exitMs = variant === 'drawer' ? 190 : 170
  const { mounted, visible } = useAnimatedPresence(open, exitMs)

  useBackLayer(open, onClose)

  useEffect(() => {
    if (variant !== 'drawer' || !open) return
    return holdDrawerCapsule()
  }, [variant, open])

  if (!mounted) return null

  const state = visible ? 'open' : 'closed'

  if (variant === 'drawer') {
    return (
      <div
        className="oc-drawer-backdrop"
        data-state={state}
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          data-state={state}
          className={`oc-drawer-panel ${maxWidthClass}`}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      </div>
    )
  }

  return (
    <div
      className="oc-modal-backdrop"
      data-state={state}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-state={state}
        className={`oc-modal-panel ${maxWidthClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
