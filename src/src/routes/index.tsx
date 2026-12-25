import { useCallback, useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { ArrowLeftRight, Calendar, Users } from 'lucide-react'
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

  return (
    <div className="flex min-h-full flex-col">
      {/* 沉浸式顶栏：严格对齐宿主胶囊中线，无冗余控件，无手动语言切换 */}
      <header className="oc-app-header sticky top-0 z-20 bg-canvas/90 backdrop-blur-md">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <h1 className="truncate text-base font-semibold text-foreground md:text-lg">
            {t('appTitle')}
          </h1>

          {/* 桌面端一级 Tab 放在顶栏同一行，高度对齐 --capsule-height */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-1 md:flex"
          >
            {tabs.map((tb) => {
              const Icon = tb.icon
              const active = activeTab === tb.key
              return (
                <button
                  key={tb.key}
                  type="button"
                  onClick={() => setActiveTab(tb.key)}
                  className={`oc-header-btn ${
                    active
                      ? 'bg-brand text-white'
                      : 'bg-fill text-text-2 oc-hover-fill'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tb.label}</span>
                  {tb.badge && tb.badge > 0 ? (
                    <span
                      className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold ${
                        active
                          ? 'bg-white/25 text-white'
                          : 'bg-danger text-white'
                      }`}
                    >
                      {tb.badge}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      {/* 移动端紧凑 3-Tab 分段条（零横向溢出） */}
      <div className="px-4 pb-3 md:hidden">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-fill p-1">
          {tabs.map((tb) => {
            const active = activeTab === tb.key
            return (
              <button
                key={tb.key}
                type="button"
                onClick={() => setActiveTab(tb.key)}
                className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-segment text-foreground shadow-xs'
                    : 'text-text-2'
                }`}
              >
                <span className="truncate">{tb.label}</span>
                {tb.badge && tb.badge > 0 ? (
                  <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
                    {tb.badge}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* 主体内容 */}
      <main className="oc-safe-bottom mx-auto w-full max-w-6xl flex-1 px-4 md:px-6">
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
            onRefresh={refreshCore}
          />
        )}
      </main>
    </div>
  )
}
