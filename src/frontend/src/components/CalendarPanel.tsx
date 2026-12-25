import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Plus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import { AnimatedModal } from '@/components/AnimatedModal'
import { AppSelect } from '@/components/ui/AppSelect'
import { UserChip } from '@/components/UserChip'
import { api } from '@/lib/api'
import { buildScheduleXlsxBase64 } from '@/lib/export'
import { swrCache } from '@/lib/swr-cache'
import {
  addDaysYmd,
  getIsoWeekday,
  getMonthGridRange,
  getWeekStart,
  isWeekendYmd,
  listWeekDates,
  todayYmd,
} from '@/lib/dates'
import {
  confirmAction,
  downloadDooTaskFile,
  pickDooTaskSingleUser,
  showToast,
} from '@/lib/dootask'
import { useLocale } from '@/lib/i18n'
import type {
  AuthUser,
  AutoGeneratePreviewItem,
  CurrentOncallEntry,
  DutyAssignment,
  ScheduleGroup,
} from '@/lib/types'

interface CalendarPanelProps {
  user: AuthUser
  schedules: Array<ScheduleGroup>
  currentOncall: Array<CurrentOncallEntry>
  initialDate?: string
  initialScheduleId?: string
  autoGenTrigger?: number
  onRefreshAll: () => Promise<void>
  onOpenSwapForAssignment: (assignment: DutyAssignment) => void
  onOpenHandoverForAssignment: (assignment: DutyAssignment) => void
}

type ViewMode = 'week' | 'month'

export function CalendarPanel({
  user,
  schedules,
  currentOncall,
  initialDate,
  initialScheduleId,
  autoGenTrigger,
  onRefreshAll,
  onOpenSwapForAssignment,
  onOpenHandoverForAssignment,
}: CalendarPanelProps) {
  const { t } = useLocale()
  const today = todayYmd()

  const [viewMode, setViewMode] = useState<ViewMode>('week')
  const [anchorDate, setAnchorDate] = useState<string>(initialDate || today)
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    initialScheduleId || 'all',
  )
  const initialCacheKey = useMemo(() => {
    const ws = getWeekStart(initialDate || today)
    const end = addDaysYmd(ws, 6)
    return `${ws}:${end}:${initialScheduleId || 'all'}`
  }, [initialDate, initialScheduleId, today])
  const [assignments, setAssignments] = useState<Array<DutyAssignment>>(
    () => swrCache.assignments.get(initialCacheKey) ?? [],
  )
  const [loading, setLoading] = useState(
    () => !swrCache.assignments.has(initialCacheKey),
  )
  const [exporting, setExporting] = useState(false)

  // Modals (retain last payload so exit animation renders smoothly)
  const [editModal, setEditModal] = useState<{
    date: string
    assignment?: DutyAssignment
    scheduleId?: string
    shiftId?: string
  } | null>(null)
  const [lastEditModal, setLastEditModal] = useState<{
    date: string
    assignment?: DutyAssignment
    scheduleId?: string
    shiftId?: string
  } | null>(null)
  const [autoGenOpen, setAutoGenOpen] = useState(false)

  useEffect(() => {
    if (editModal) setLastEditModal(editModal)
  }, [editModal])

  useEffect(() => {
    if (autoGenTrigger && autoGenTrigger > 0) {
      setAutoGenOpen(true)
    }
  }, [autoGenTrigger])

  const dateRange = useMemo(() => {
    if (viewMode === 'week') {
      const ws = getWeekStart(anchorDate)
      const dates = listWeekDates(ws)
      return {
        start: ws,
        end: dates[6],
        dates,
        monthPrefix: anchorDate.slice(0, 7),
        label: `${ws} ~ ${dates[6]}`,
      }
    }
    const [y, m] = anchorDate.split('-').map(Number)
    const grid = getMonthGridRange(y, m)
    return {
      start: grid.gridStart,
      end: grid.gridEnd,
      dates: grid.dates,
      monthPrefix: `${y}-${String(m).padStart(2, '0')}`,
      label: `${y}-${String(m).padStart(2, '0')}`,
    }
  }, [viewMode, anchorDate])

  const loadAssignments = useCallback(async () => {
    const cacheKey = `${dateRange.start}:${dateRange.end}:${selectedScheduleId}`
    const cached = swrCache.assignments.get(cacheKey)
    if (cached) {
      setAssignments(cached)
      setLoading(false)
    } else {
      setLoading(true)
    }
    try {
      const res = await api.listAssignments({
        start: dateRange.start,
        end: dateRange.end,
        scheduleId:
          selectedScheduleId !== 'all' ? selectedScheduleId : undefined,
      })
      swrCache.assignments.set(cacheKey, res.items)
      setAssignments(res.items)
    } catch (err) {
      await showToast(
        'error',
        err instanceof Error ? err.message : '加载排班失败',
      )
    } finally {
      setLoading(false)
    }
  }, [dateRange.start, dateRange.end, selectedScheduleId])

  useEffect(() => {
    void loadAssignments()
  }, [loadAssignments])

  const assignmentsByDate = useMemo(() => {
    const map = new Map<string, Array<DutyAssignment>>()
    for (const a of assignments) {
      const list = map.get(a.dutyDate) ?? []
      list.push(a)
      map.set(a.dutyDate, list)
    }
    return map
  }, [assignments])

  const shiftPeriod = (dir: -1 | 1) => {
    if (viewMode === 'week') {
      setAnchorDate(addDaysYmd(anchorDate, dir * 7))
    } else {
      const [y, m] = anchorDate.split('-').map(Number)
      const dt = new Date(Date.UTC(y, m - 1 + dir, 1))
      const yy = dt.getUTCFullYear()
      const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
      setAnchorDate(`${yy}-${mm}-01`)
    }
  }

  const handleExportExcel = async () => {
    setExporting(true)
    try {
      const res = await api.listAssignments({
        start: dateRange.start,
        end: dateRange.end,
        scheduleId:
          selectedScheduleId !== 'all' ? selectedScheduleId : undefined,
      })
      const contentBase64 = buildScheduleXlsxBase64(res.items)
      const filename = `oncall-schedule-${dateRange.start}_${dateRange.end}.xlsx`
      const exported = await api.exportFile({
        filename,
        contentBase64,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      await downloadDooTaskFile(
        exported.downloadUrl || exported.url,
        exported.filename,
      )
    } catch (err) {
      await showToast(
        'error',
        err instanceof Error ? err.message : '导出失败',
      )
    } finally {
      setExporting(false)
    }
  }

  const visibleOncall = useMemo(() => {
    if (selectedScheduleId === 'all') return currentOncall
    return currentOncall.filter((c) => c.scheduleId === selectedScheduleId)
  }, [currentOncall, selectedScheduleId])

  const handleCellClick = (date: string, assignment?: DutyAssignment) => {
    if (assignment) {
      setEditModal({
        date,
        assignment,
        scheduleId: assignment.scheduleId,
        shiftId: assignment.shiftId,
      })
    } else if (user.isAdmin && schedules.length > 0) {
      const defSched =
        selectedScheduleId !== 'all'
          ? schedules.find((s) => s.id === selectedScheduleId) ?? schedules[0]
          : schedules[0]
      setEditModal({
        date,
        scheduleId: defSched.id,
        shiftId: defSched.shifts[0]?.id,
      })
    }
  }

  const weekdayLabels = [
    t('wd1'),
    t('wd2'),
    t('wd3'),
    t('wd4'),
    t('wd5'),
    t('wd6'),
    t('wd7'),
  ]

  // For mobile narrow view in month mode, only show days belonging to the active month
  const mobileDates = useMemo(() => {
    if (viewMode === 'week') return dateRange.dates
    return dateRange.dates.filter((d) => d.startsWith(dateRange.monthPrefix))
  }, [viewMode, dateRange])

  return (
    <div className="space-y-4">
      {/* 1. 当前当班高亮卡片 */}
      <section aria-label={t('oncallNowTitle')}>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-brand" />
            <h2 className="text-sm font-semibold text-foreground">
              {t('oncallNowTitle')}
            </h2>
          </div>
          <span className="text-xs text-text-3">{today}</span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visibleOncall.map((entry) => (
            <div
              key={`${entry.scheduleId}-${entry.shiftId}`}
              className="oc-card relative overflow-hidden"
            >
              <div
                className="absolute inset-y-0 left-0 w-1"
                style={{ backgroundColor: entry.scheduleColor || '#84c56a' }}
              />
              <div className="flex flex-wrap items-start justify-between gap-2 pl-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {entry.scheduleName}
                    </span>
                    {entry.shiftName ? (
                      <span className="shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-text">
                        {entry.shiftName} {entry.startTime}-{entry.endTime}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="mt-3 pl-2">
                {entry.primary ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <UserChip
                      userid={entry.primary.userid}
                      name={entry.primary.name}
                      avatar={entry.primary.avatar}
                      roleBadge={t('primaryRole')}
                      size="md"
                    />
                    {entry.backup ? (
                      <UserChip
                        userid={entry.backup.userid}
                        name={entry.backup.name}
                        avatar={entry.backup.avatar}
                        roleBadge={t('backupRole')}
                        size="md"
                      />
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs text-text-3">{t('noOncallNow')}</p>
                )}
                {entry.note ? (
                  <p className="mt-2 truncate text-xs text-text-2">
                    {entry.note}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. 控制栏：排班组筛选 + 周/月切换 + 导航 + 自动排班/导出 */}
      <section className="oc-card space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          {/* 排班组筛选胶囊 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedScheduleId('all')}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                selectedScheduleId === 'all'
                  ? 'bg-brand text-white'
                  : 'bg-fill text-text-2 oc-hover-fill'
              }`}
            >
              {t('allSchedules')}
            </button>
            {schedules.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedScheduleId(s.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  selectedScheduleId === s.id
                    ? 'bg-brand text-white'
                    : 'bg-fill text-text-2 oc-hover-fill'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor:
                      selectedScheduleId === s.id ? '#ffffff' : s.color,
                  }}
                />
                <span>{s.name}</span>
              </button>
            ))}
          </div>

          {/* 右侧操作按钮（导出 Excel；自动排班已统一收口至顶栏右侧主按钮） */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exporting}
              className="oc-btn-secondary"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{exporting ? t('exporting') : t('exportExcel')}</span>
            </button>
          </div>
        </div>

        {/* 日期导航 + 周/月视图切换 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              className="oc-btn-secondary !px-2"
              aria-label="Previous"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(today)}
              className="oc-btn-secondary"
            >
              {t('today')}
            </button>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              className="oc-btn-secondary !px-2"
              aria-label="Next"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-1 text-sm font-semibold text-foreground">
              {dateRange.label}
            </span>
          </div>

          <div className="inline-flex rounded-lg bg-fill p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('week')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                viewMode === 'week'
                  ? 'bg-segment text-foreground shadow-xs'
                  : 'text-text-2'
              }`}
            >
              {t('viewWeek')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                viewMode === 'month'
                  ? 'bg-segment text-foreground shadow-xs'
                  : 'text-text-2'
              }`}
            >
              {t('viewMonth')}
            </button>
          </div>
        </div>

        {/* 3A. 宽屏矩阵日历网格 (>= 768px) */}
        <div className="hidden md:block">
          <div className="grid grid-cols-7 gap-2 pb-2">
            {weekdayLabels.map((lbl, idx) => (
              <div
                key={lbl}
                className={`text-center text-xs font-medium ${
                  idx >= 5 ? 'text-text-3' : 'text-text-2'
                }`}
              >
                {lbl}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-2">
            {dateRange.dates.map((date) => {
              const dayItems = assignmentsByDate.get(date) ?? []
              const isToday = date === today
              const isOtherMonth =
                viewMode === 'month' && !date.startsWith(dateRange.monthPrefix)
              const weekend = isWeekendYmd(date)

              return (
                <div
                  key={date}
                  onClick={() => handleCellClick(date)}
                  className={`group flex flex-col rounded-xl p-2 transition-colors ${
                    viewMode === 'week' ? 'min-h-[156px]' : 'min-h-[108px]'
                  } ${
                    isToday
                      ? 'bg-primary-soft/60 ring-1 ring-brand'
                      : weekend
                        ? 'bg-fill-subtle'
                        : 'bg-block-2'
                  } ${isOtherMonth ? 'opacity-45' : ''} ${
                    user.isAdmin ? 'cursor-pointer oc-hover-fill' : ''
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span
                      className={`text-xs font-semibold ${
                        isToday ? 'text-primary-text' : 'text-foreground'
                      }`}
                    >
                      {date.slice(5)}
                    </span>
                    {user.isAdmin ? (
                      <span className="opacity-0 transition-opacity group-hover:opacity-100">
                        <Plus className="h-3.5 w-3.5 text-text-3" />
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-1 flex-col gap-1.5">
                    {loading && dayItems.length === 0 ? (
                      <div className="h-6 animate-pulse rounded bg-fill" />
                    ) : dayItems.length === 0 ? (
                      <span className="text-[11px] text-text-4">
                        {t('emptyDay')}
                      </span>
                    ) : (
                      dayItems.map((item) => (
                        <div
                          key={item.id}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleCellClick(date, item)
                          }}
                          className="cursor-pointer rounded-lg bg-block p-1.5 text-left transition-colors oc-hover-fill"
                          style={{
                            borderLeft: `3px solid ${item.scheduleColor || '#84c56a'}`,
                          }}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-[10px] font-medium text-text-3">
                              {item.scheduleName} · {item.shiftName}
                            </span>
                            {item.source === 'swap' ? (
                              <span className="shrink-0 rounded bg-warning-soft px-1 text-[9px] font-medium text-warning-text">
                                换
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <UserChip
                              userid={item.primaryUserId}
                              name={item.primaryName}
                              avatar={item.primaryAvatar}
                            />
                            {viewMode === 'week' && item.backupUserId ? (
                              <UserChip
                                userid={item.backupUserId}
                                name={item.backupName}
                                avatar={item.backupAvatar}
                                roleBadge="备"
                              />
                            ) : null}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 3B. 窄屏按天色块卡片 (< 768px，零横向溢出) */}
        <div className="space-y-2 md:hidden">
          {mobileDates.map((date) => {
            const dayItems = assignmentsByDate.get(date) ?? []
            const isToday = date === today
            const wd = getIsoWeekday(date)

            return (
              <div
                key={date}
                className={`rounded-xl p-3 ${
                  isToday ? 'bg-primary-soft/60 ring-1 ring-brand' : 'bg-block-2'
                }`}
              >
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-sm font-semibold ${
                        isToday ? 'text-primary-text' : 'text-foreground'
                      }`}
                    >
                      {date}
                    </span>
                    <span className="text-xs text-text-3">
                      {t(`wd${wd}`)}
                    </span>
                    {isToday ? (
                      <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-medium text-white">
                        {t('today')}
                      </span>
                    ) : null}
                  </div>
                  {user.isAdmin && schedules.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => handleCellClick(date)}
                      className="inline-flex items-center gap-1 rounded-lg bg-fill-button px-2 py-1 text-xs font-medium text-foreground"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('addShiftShort')}</span>
                    </button>
                  ) : null}
                </div>

                {dayItems.length === 0 ? (
                  <p className="text-xs text-text-4">{t('emptyDay')}</p>
                ) : (
                  <div className="space-y-2">
                    {dayItems.map((item) => (
                      <div
                        key={item.id}
                        onClick={() => handleCellClick(date, item)}
                        className="rounded-xl bg-block p-2.5"
                        style={{
                          borderLeft: `3px solid ${item.scheduleColor || '#84c56a'}`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-foreground">
                            {item.scheduleName} · {item.shiftName}
                          </span>
                          <span className="shrink-0 text-[11px] text-text-3">
                            {item.startTime}-{item.endTime}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <UserChip
                            userid={item.primaryUserId}
                            name={item.primaryName}
                            avatar={item.primaryAvatar}
                            roleBadge={t('primaryRole')}
                          />
                          {item.backupUserId ? (
                            <UserChip
                              userid={item.backupUserId}
                              name={item.backupName}
                              avatar={item.backupAvatar}
                              roleBadge={t('backupRole')}
                            />
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* 单日排班编辑 / 快捷操作弹窗（带平滑进出场过渡） */}
      <AnimatedModal
        open={Boolean(editModal)}
        onClose={() => setEditModal(null)}
        maxWidthClass="max-w-md"
      >
        {lastEditModal ? (
          <DayOverrideModalContent
            key={`${lastEditModal.date}-${lastEditModal.assignment?.id ?? lastEditModal.shiftId ?? 'new'}`}
            user={user}
            schedules={schedules}
            initial={lastEditModal}
            onClose={() => setEditModal(null)}
            onSaved={async () => {
              setEditModal(null)
              await Promise.all([loadAssignments(), onRefreshAll()])
            }}
            onRequestSwap={(asgn) => {
              setEditModal(null)
              onOpenSwapForAssignment(asgn)
            }}
            onWriteHandover={(asgn) => {
              setEditModal(null)
              onOpenHandoverForAssignment(asgn)
            }}
          />
        ) : null}
      </AnimatedModal>

      {/* 一键自动排班弹窗（带平滑进出场过渡） */}
      <AnimatedModal
        open={autoGenOpen}
        onClose={() => setAutoGenOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <AutoGenerateModalContent
          schedules={schedules}
          defaultScheduleId={
            selectedScheduleId !== 'all'
              ? selectedScheduleId
              : schedules[0]?.id || ''
          }
          onClose={() => setAutoGenOpen(false)}
          onApplied={async () => {
            setAutoGenOpen(false)
            await Promise.all([loadAssignments(), onRefreshAll()])
          }}
        />
      </AnimatedModal>
    </div>
  )
}

function DayOverrideModalContent({
  user,
  schedules,
  initial,
  onClose,
  onSaved,
  onRequestSwap,
  onWriteHandover,
}: {
  user: AuthUser
  schedules: Array<ScheduleGroup>
  initial: {
    date: string
    assignment?: DutyAssignment
    scheduleId?: string
    shiftId?: string
  }
  onClose: () => void
  onSaved: () => Promise<void>
  onRequestSwap: (assignment: DutyAssignment) => void
  onWriteHandover: (assignment: DutyAssignment) => void
}) {
  const { t } = useLocale()
  const existing = initial.assignment

  const [scheduleId, setScheduleId] = useState(
    initial.scheduleId || schedules[0]?.id || '',
  )
  const activeSchedule =
    schedules.find((s) => s.id === scheduleId) ?? schedules[0]

  const [shiftId, setShiftId] = useState(
    initial.shiftId || activeSchedule?.shifts[0]?.id || '',
  )
  const [primaryUser, setPrimaryUser] = useState<{
    userid: number
    userName: string
    userAvatar: string
  } | null>(
    existing
      ? {
          userid: existing.primaryUserId,
          userName: existing.primaryName,
          userAvatar: existing.primaryAvatar,
        }
      : activeSchedule?.members[0]
        ? {
            userid: activeSchedule.members[0].userid,
            userName: activeSchedule.members[0].userName,
            userAvatar: activeSchedule.members[0].userAvatar,
          }
        : null,
  )
  const [backupUser, setBackupUser] = useState<{
    userid: number
    userName: string
    userAvatar: string
  } | null>(
    existing && existing.backupUserId
      ? {
          userid: existing.backupUserId,
          userName: existing.backupName,
          userAvatar: existing.backupAvatar,
        }
      : null,
  )
  const [note, setNote] = useState(existing?.note ?? '')
  const [saving, setSaving] = useState(false)

  const handlePickUser = async (target: 'primary' | 'backup') => {
    const picked = await pickDooTaskSingleUser(
      target === 'primary' ? primaryUser?.userid : backupUser?.userid,
    )
    if (picked) {
      if (target === 'primary') setPrimaryUser(picked)
      else setBackupUser(picked)
    }
  }

  const handleSave = async () => {
    if (!scheduleId || !shiftId || !primaryUser) {
      await showToast('warning', '请选择排班组、班次与主值班人')
      return
    }
    setSaving(true)
    try {
      await api.upsertAssignment({
        scheduleId,
        shiftId,
        dutyDate: initial.date,
        primaryUserId: primaryUser.userid,
        primaryName: primaryUser.userName,
        primaryAvatar: primaryUser.userAvatar,
        backupUserId: backupUser?.userid ?? null,
        backupName: backupUser?.userName ?? '',
        backupAvatar: backupUser?.userAvatar ?? '',
        note,
      })
      await showToast('success', t('assignmentSaved'))
      await onSaved()
    } catch (err) {
      await showToast('error', err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!existing) return
    const ok = await confirmAction({
      title: t('deleteAssignmentConfirmTitle'),
      content: t('deleteAssignmentConfirmContent', {
        date: existing.dutyDate,
        shift: existing.shiftName || '',
      }),
      okType: 'danger',
    })
    if (!ok) return
    setSaving(true)
    try {
      await api.deleteAssignment(existing.id)
      await showToast('success', t('assignmentDeleted'))
      await onSaved()
    } catch (err) {
      await showToast('error', err instanceof Error ? err.message : '删除失败')
    } finally {
      setSaving(false)
    }
  }

  const canRequestSwap =
    existing &&
    (user.isAdmin ||
      existing.primaryUserId === user.userid ||
      existing.backupUserId === user.userid)

  return (
    <>
        <div className="flex items-center justify-between border-b border-separator px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-text-2 oc-hover-fill"
              aria-label={t('close')}
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="text-sm font-semibold text-foreground">
              {t('dayOverrideTitle')} · {initial.date}
            </h3>
          </div>
        </div>

        <div className="space-y-4 overflow-y-auto p-4">
          {/* 非管理员或已有排班时提供快捷入口：换班/代班 + 写交接 */}
          {existing ? (
            <div className="flex flex-wrap gap-2">
              {canRequestSwap ? (
                <button
                  type="button"
                  onClick={() => onRequestSwap(existing)}
                  className="oc-btn-secondary flex-1"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span>{t('requestSwapFromCell')}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onWriteHandover(existing)}
                className="oc-btn-secondary flex-1"
              >
                <ClipboardList className="h-3.5 w-3.5" />
                <span>{t('writeHandoverFromCell')}</span>
              </button>
            </div>
          ) : null}

          {user.isAdmin ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-2">
                    {t('scheduleGroupLabel')}
                  </label>
                  <AppSelect
                    value={scheduleId}
                    disabled={Boolean(existing)}
                    options={schedules.map((s) => ({
                      value: s.id,
                      label: s.name,
                    }))}
                    onValueChange={(nextId) => {
                      setScheduleId(nextId)
                      const sc = schedules.find((s) => s.id === nextId)
                      setShiftId(sc?.shifts[0]?.id || '')
                    }}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-text-2">
                    {t('shiftTemplateLabel')}
                  </label>
                  <AppSelect
                    value={shiftId}
                    disabled={Boolean(existing)}
                    options={(activeSchedule?.shifts ?? []).map((sh) => ({
                      value: sh.id,
                      label: `${sh.name} (${sh.startTime}-${sh.endTime})`,
                    }))}
                    onValueChange={(val) => setShiftId(val)}
                  />
                </div>
              </div>

              {/* 主值班人 */}
              <div>
                <label className="mb-1 block text-xs font-medium text-text-2">
                  {t('primaryMemberLabel')}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <AppSelect
                    className="flex-1"
                    value={primaryUser ? String(primaryUser.userid) : ''}
                    options={[
                      { value: '', label: '--' },
                      ...(activeSchedule?.members ?? []).map((m) => ({
                        value: String(m.userid),
                        label: `${m.userName} (#${m.userid})`,
                      })),
                      ...(primaryUser &&
                      !(activeSchedule?.members ?? []).some(
                        (m) => m.userid === primaryUser.userid,
                      )
                        ? [
                            {
                              value: String(primaryUser.userid),
                              label: `${primaryUser.userName} (#${primaryUser.userid})`,
                            },
                          ]
                        : []),
                    ]}
                    onValueChange={(val) => {
                      const uid = Number(val)
                      const m = activeSchedule?.members.find(
                        (x) => x.userid === uid,
                      )
                      if (m) {
                        setPrimaryUser({
                          userid: m.userid,
                          userName: m.userName,
                          userAvatar: m.userAvatar,
                        })
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickUser('primary')}
                    className="oc-btn-secondary shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>{t('pickMember')}</span>
                  </button>
                </div>
              </div>

              {/* 备值班人 */}
              <div>
                <label className="mb-1 block text-xs font-medium text-text-2">
                  {t('backupMemberLabel')}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <AppSelect
                    className="flex-1"
                    value={backupUser ? String(backupUser.userid) : ''}
                    options={[
                      { value: '', label: t('clearMember') },
                      ...(activeSchedule?.members ?? []).map((m) => ({
                        value: String(m.userid),
                        label: `${m.userName} (#${m.userid})`,
                      })),
                      ...(backupUser &&
                      !(activeSchedule?.members ?? []).some(
                        (m) => m.userid === backupUser.userid,
                      )
                        ? [
                            {
                              value: String(backupUser.userid),
                              label: `${backupUser.userName} (#${backupUser.userid})`,
                            },
                          ]
                        : []),
                    ]}
                    onValueChange={(val) => {
                      const uid = Number(val)
                      if (!uid) {
                        setBackupUser(null)
                        return
                      }
                      const m = activeSchedule?.members.find(
                        (x) => x.userid === uid,
                      )
                      if (m) {
                        setBackupUser({
                          userid: m.userid,
                          userName: m.userName,
                          userAvatar: m.userAvatar,
                        })
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickUser('backup')}
                    className="oc-btn-secondary shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>{t('pickMember')}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-text-2">
                  {t('noteLabel')}
                </label>
                <textarea
                  className="oc-textarea"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t('notePlaceholder')}
                  rows={2}
                />
              </div>
            </>
          ) : existing ? (
            <div className="space-y-2 rounded-xl bg-block-2 p-3 text-sm">
              <div className="font-medium text-foreground">
                {existing.scheduleName} · {existing.shiftName} (
                {existing.startTime}-{existing.endTime})
              </div>
              <div className="flex flex-wrap gap-2">
                <UserChip
                  userid={existing.primaryUserId}
                  name={existing.primaryName}
                  avatar={existing.primaryAvatar}
                  roleBadge={t('primaryRole')}
                  size="md"
                />
                {existing.backupUserId ? (
                  <UserChip
                    userid={existing.backupUserId}
                    name={existing.backupName}
                    avatar={existing.backupAvatar}
                    roleBadge={t('backupRole')}
                    size="md"
                  />
                ) : null}
              </div>
              {existing.note ? (
                <p className="text-xs text-text-2">{existing.note}</p>
              ) : null}
            </div>
          ) : null}
        </div>

        {user.isAdmin ? (
          <div className="flex items-center justify-between gap-2 border-t border-separator px-4 py-3">
            {existing ? (
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving}
                className="oc-btn-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t('deleteAssignment')}</span>
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="oc-btn-secondary"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="oc-btn-primary"
              >
                {saving ? t('saving') : t('save')}
              </button>
            </div>
          </div>
        ) : null}
    </>
  )
}

function AutoGenerateModalContent({
  schedules,
  defaultScheduleId,
  onClose,
  onApplied,
}: {
  schedules: Array<ScheduleGroup>
  defaultScheduleId: string
  onClose: () => void
  onApplied: () => Promise<void>
}) {
  const { t } = useLocale()
  const today = todayYmd()

  const [scheduleId, setScheduleId] = useState(
    defaultScheduleId || schedules[0]?.id || '',
  )
  const [startDate, setStartDate] = useState(today)
  const [endDate, setEndDate] = useState(addDaysYmd(today, 13))
  const [startMemberIndex, setStartMemberIndex] = useState(0)
  const [mode, setMode] = useState<'fill_empty' | 'overwrite'>('fill_empty')

  const [preview, setPreview] = useState<{
    items: Array<AutoGeneratePreviewItem>
    created: number
    overwritten: number
    skipped: number
  } | null>(null)
  const [busy, setBusy] = useState(false)

  const activeSchedule = schedules.find((s) => s.id === scheduleId)

  const handlePreview = async () => {
    if (!scheduleId) return
    setBusy(true)
    try {
      const res = await api.autoGenerateSchedule(scheduleId, {
        startDate,
        endDate,
        startMemberIndex,
        mode,
        preview: true,
      })
      setPreview(res)
    } catch (err) {
      await showToast('error', err instanceof Error ? err.message : '预览失败')
    } finally {
      setBusy(false)
    }
  }

  const handleApply = async () => {
    if (!scheduleId) return
    // If mode is overwrite and there are overwrites, confirm via host dialog.confirm
    if (mode === 'overwrite') {
      const overwriteCount = preview?.overwritten ?? 0
      const ok = await confirmAction({
        title: t('overwriteConfirmTitle'),
        content: t('overwriteConfirmContent', {
          n: overwriteCount > 0 ? overwriteCount : '全部',
        }),
        okType: 'warning',
      })
      if (!ok) return
    }

    setBusy(true)
    try {
      const res = await api.autoGenerateSchedule(scheduleId, {
        startDate,
        endDate,
        startMemberIndex,
        mode,
        preview: false,
      })
      await showToast(
        'success',
        t('autoGenSuccess', {
          create: res.created,
          overwrite: res.overwritten,
        }),
      )
      await onApplied()
    } catch (err) {
      await showToast('error', err instanceof Error ? err.message : '排班失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
        <div className="flex items-center justify-between border-b border-separator px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-text-2 oc-hover-fill"
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="text-sm font-semibold text-foreground">
              {t('autoGenTitle')}
            </h3>
          </div>
          <CalendarIcon className="h-4 w-4 text-text-3" />
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-text-2">
              {t('scheduleGroupLabel')}
            </label>
            <AppSelect
              value={scheduleId}
              options={schedules.map((s) => ({
                value: s.id,
                label: `${s.name} (${s.rotationType === 'weekly' ? t('rotationWeekly') : t('rotationDaily')})`,
              }))}
              onValueChange={(val) => {
                setScheduleId(val)
                setStartMemberIndex(0)
                setPreview(null)
              }}
            />
          </div>

          {activeSchedule && activeSchedule.members.length === 0 ? (
            <p className="rounded-xl bg-warning-soft p-3 text-xs text-warning-text">
              {t('noMembersHint')}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-text-2">
                {t('startDate')}
              </label>
              <input
                type="date"
                className="oc-input"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  setPreview(null)
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-text-2">
                {t('endDate')}
              </label>
              <input
                type="date"
                className="oc-input"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value)
                  setPreview(null)
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-text-2">
                {t('startMember')}
              </label>
              <AppSelect
                value={String(startMemberIndex)}
                options={(activeSchedule?.members ?? []).map((m, idx) => ({
                  value: String(idx),
                  label: `#${idx + 1} ${m.userName}`,
                }))}
                onValueChange={(val) => {
                  setStartMemberIndex(Number(val))
                  setPreview(null)
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-text-2">
                {t('fillMode')}
              </label>
              <AppSelect
                value={mode}
                options={[
                  { value: 'fill_empty', label: t('modeFillEmpty') },
                  { value: 'overwrite', label: t('modeOverwrite') },
                ]}
                onValueChange={(val) => {
                  setMode(val as 'fill_empty' | 'overwrite')
                  setPreview(null)
                }}
              />
            </div>
          </div>

          {preview ? (
            <div className="space-y-2 rounded-xl bg-block-2 p-3">
              <p className="text-xs font-medium text-primary-text">
                {t('previewSummary', {
                  create: preview.created,
                  overwrite: preview.overwritten,
                  skip: preview.skipped,
                })}
              </p>
              <div className="max-h-48 space-y-1 overflow-y-auto text-xs">
                {preview.items.slice(0, 40).map((it) => (
                  <div
                    key={`${it.dutyDate}-${it.shiftId}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-block px-2.5 py-1.5"
                  >
                    <span className="font-medium text-foreground">
                      {it.dutyDate} · {it.shiftName}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-text-2">
                        {it.primaryName}
                        {it.backupName ? ` / 备:${it.backupName}` : ''}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          it.action === 'create'
                            ? 'bg-primary-soft text-primary-text'
                            : it.action === 'overwrite'
                              ? 'bg-warning-soft text-warning-text'
                              : 'bg-fill text-text-3'
                        }`}
                      >
                        {it.action === 'create'
                          ? '新增'
                          : it.action === 'overwrite'
                            ? '覆盖'
                            : '跳过'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-separator px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="oc-btn-secondary"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={handlePreview}
            disabled={busy || !activeSchedule?.members.length}
            className="oc-btn-secondary"
          >
            {t('previewBtn')}
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={busy || !activeSchedule?.members.length}
            className="oc-btn-primary"
          >
            {t('applyBtn')}
          </button>
        </div>
    </>
  )
}
