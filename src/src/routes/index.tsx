import { useCallback, useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import {
  ArrowLeftRight,
  Calendar,
  CalendarCheck2,
  Plus,
  Sparkles,
  Users,
} from 'lucide-react'
import { CalendarPanel } from '#/components/CalendarPanel'
import { SchedulesPanel } from '#/components/SchedulesPanel'
import { SwapsHandoverPanel } from '#/components/SwapsHandoverPanel'
import { api } from '#/lib/api'
import type { MeResponse } from '#/lib/api'
import { isValidYmd } from '#/lib/dates'
import { showToast, useDooTask } from '#/lib/dootask'
import { useLocale } from '#/lib/i18n'
import type {
  CurrentOncallEntry,
  DutyAssignment,
  ScheduleGroup,
} from '#/lib/types'

export const Route = createFileRoute('/')({
  component: OncallWorkspace,
})

type TabKey = 'calendar' | 'swaps' | 'schedules'

function OncallWorkspace() {
  const { t } = useLocale()
  const { status: hostStatus } = useDooTask()

  const [me, setMe] = useState<MeResponse | null>(null)
  const [activeTab, setActiveTab] = useState<TabKey>('calendar')
  const [pendingSwapCount, setPendingSwapCount] = useState(0)
  const [schedules, setSchedules] = useState<Array<ScheduleGroup>>([])
  const [currentOncall, setCurrentOncall] = useState<Array<CurrentOncallEntry>>(
    [],
  )

  const [initialDate, setInitialDate] = useState<string | undefined>()
  const [initialScheduleId, setInitialScheduleId] = useState<
    string | undefined
  >()

  const [prefillSwapAssignment, setPrefillSwapAssignment] =
    useState<DutyAssignment | null>(null)
  const [prefillHandoverAssignment, setPrefillHandoverAssignment] =
    useState<DutyAssignment | null>(null)

  // Header primary CTA triggers
  const [autoGenTrigger, setAutoGenTrigger] = useState(0)
  const [createSwapTrigger, setCreateSwapTrigger] = useState(0)
  const [createScheduleTrigger, setCreateScheduleTrigger] = useState(0)

  // 启动时消费一次 URL 深链参数（?tab=...&date=...&schedule=...），随后 replaceState 清理
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const tabParam = url.searchParams.get('tab')
    const dateParam = url.searchParams.get('date')
    const schedParam = url.searchParams.get('schedule')
    let changed = false

    if (
      tabParam &&
      (tabParam === 'calendar' ||
        tabParam === 'swaps' ||
        tabParam === 'schedules')
    ) {
      setActiveTab(tabParam)
      url.searchParams.delete('tab')
      changed = true
    }
    if (dateParam && isValidYmd(dateParam)) {
      setInitialDate(dateParam)
      url.searchParams.delete('date')
      changed = true
    }
    if (schedParam) {
      setInitialScheduleId(schedParam)
      url.searchParams.delete('schedule')
      changed = true
    }
    if (url.searchParams.has('swapId')) {
      url.searchParams.delete('swapId')
      changed = true
    }
    if (changed) {
      window.history.replaceState({}, '', url.pathname + url.search + url.hash)
    }
  }, [])

  const refreshCore = useCallback(async () => {
    try {
      const [meRes, schedRes, curRes] = await Promise.all([
        api.getMe(),
        api.listSchedules(false),
        api.getCurrentOncall(),
      ])
      setMe(meRes)
      setPendingSwapCount(meRes.pendingSwapCount)
      setSchedules(schedRes.items)
      setCurrentOncall(curRes.items)
    } catch (err) {
      await showToast(
        'error',
        err instanceof Error ? err.message : '加载数据失败',
      )
    }
  }, [])

  useEffect(() => {
    if (hostStatus === 'loading') return
    void refreshCore()
  }, [hostStatus, refreshCore])

  const tabs: Array<{
    key: TabKey
    label: string
    icon: typeof Calendar
    badge?: number
  }> = [
    { key: 'calendar', label: t('tabCalendar'), icon: Calendar },
    {
      key: 'swaps',
      label: t('tabSwaps'),
      icon: ArrowLeftRight,
      badge: pendingSwapCount,
    },
    { key: 'schedules', label: t('tabSchedules'), icon: Users },
  ]

  const isAdmin = Boolean(me?.user.isAdmin)

  const renderHeaderAction = () => {
    if (!me) return null
    if (activeTab === 'calendar') {
      if (isAdmin && schedules.length > 0) {
        return (
          <button
            type="button"
            onClick={() => setAutoGenTrigger((n) => n + 1)}
            className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-brand-hover md:h-8"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('autoSchedule')}</span>
            <span className="sm:hidden">{t('autoScheduleShort')}</span>
          </button>
        )
      }
      return (
        <button
          type="button"
          onClick={() => {
            setActiveTab('swaps')
            setCreateSwapTrigger((n) => n + 1)
          }}
          className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-brand-hover md:h-8"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('newSwapBtn')}</span>
        </button>
      )
    }
    if (activeTab === 'swaps') {
      return (
        <button
          type="button"
          onClick={() => setCreateSwapTrigger((n) => n + 1)}
          className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-brand-hover md:h-8"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('newSwapBtn')}</span>
        </button>
      )
    }
    if (activeTab === 'schedules' && isAdmin) {
      return (
        <button
          type="button"
          onClick={() => setCreateScheduleTrigger((n) => n + 1)}
          className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-brand-hover md:h-8"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('newScheduleBtn')}</span>
        </button>
      )
    }
    return null
  }

  return (
    <div className="flex min-h-full flex-col">
      {/* 统一沉浸式顶栏：品牌图标盒 + 分段胶囊轨 + 右侧主题绿主按钮 */}
      <header className="oc-app-header sticky top-0 z-20 bg-canvas/90 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <CalendarCheck2 className="h-4 w-4" />
          </span>
          <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
            {t('appTitle')}
          </h1>

          {/* 桌面端一级页签：统一分段胶囊轨，激活态白底轻阴影 */}
          <nav
            aria-label="Primary"
            className="ml-2 hidden items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5 md:inline-flex"
          >
            {tabs.map((tb) => {
              const Icon = tb.icon
              const active = activeTab === tb.key
              return (
                <button
                  key={tb.key}
                  type="button"
                  onClick={() => setActiveTab(tb.key)}
                  className={`inline-flex h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[13px] transition-all duration-150 ${
                    active
                      ? 'bg-background font-semibold text-foreground shadow-xs'
                      : 'font-medium text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{tb.label}</span>
                  {tb.badge && tb.badge > 0 ? (
                    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[11px] font-semibold leading-none tabular-nums text-white">
                      {tb.badge}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </nav>
        </div>

        {/* 右侧主操作按钮（紧邻宿主胶囊左侧，不遮挡胶囊） */}
        <div className="flex shrink-0 items-center gap-2">
          {renderHeaderAction()}
        </div>
      </header>

      {/* 移动端紧凑横排分段栏（< 768px） */}
      <div className="px-4 pt-2.5 pb-1 md:hidden">
        <div className="grid grid-cols-3 gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5">
          {tabs.map((tb) => {
            const active = activeTab === tb.key
            return (
              <button
                key={tb.key}
                type="button"
                onClick={() => setActiveTab(tb.key)}
                className={`inline-flex h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] transition-all duration-150 ${
                  active
                    ? 'bg-background font-semibold text-foreground shadow-xs'
                    : 'font-medium text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="truncate">{tb.label}</span>
                {tb.badge && tb.badge > 0 ? (
                  <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-semibold leading-none tabular-nums text-white">
                    {tb.badge}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* 主体内容 */}
      <main className="oc-safe-bottom mx-auto w-full max-w-6xl flex-1 px-4 pt-3 md:px-6 md:pt-4">
        {!me ? (
          <div className="space-y-3 py-4">
            <div className="h-28 animate-pulse rounded-2xl bg-block" />
            <div className="h-64 animate-pulse rounded-2xl bg-block" />
          </div>
        ) : activeTab === 'calendar' ? (
          <CalendarPanel
            user={me.user}
            schedules={schedules}
            currentOncall={currentOncall}
            initialDate={initialDate}
            initialScheduleId={initialScheduleId}
            autoGenTrigger={autoGenTrigger}
            onRefreshAll={refreshCore}
            onOpenSwapForAssignment={(asgn) => {
              setPrefillSwapAssignment(asgn)
              setActiveTab('swaps')
            }}
            onOpenHandoverForAssignment={(asgn) => {
              setPrefillHandoverAssignment(asgn)
              setActiveTab('swaps')
            }}
          />
        ) : activeTab === 'swaps' ? (
          <SwapsHandoverPanel
            user={me.user}
            schedules={schedules}
            prefillSwapAssignment={prefillSwapAssignment}
            prefillHandoverAssignment={prefillHandoverAssignment}
            createSwapTrigger={createSwapTrigger}
            onClearPrefill={() => {
              setPrefillSwapAssignment(null)
              setPrefillHandoverAssignment(null)
            }}
            onPendingCountChange={setPendingSwapCount}
            onScheduleMutated={refreshCore}
          />
        ) : (
          <SchedulesPanel
            user={me.user}
            schedules={schedules}
            createScheduleTrigger={createScheduleTrigger}
            onRefresh={refreshCore}
          />
        )}
      </main>
    </div>
  )
}
