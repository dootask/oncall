import {
  getWeekStart,
  isShiftActiveAt,
  isWeekendYmd,
  listDateRange,
  parseTimeToMinutes,
  todayYmd,
} from '#/lib/dates'
import type {
  AutoGeneratePreviewItem,
  CurrentOncallEntry,
  DutyAssignment,
  ScheduleGroup,
} from '#/lib/types'

export interface GenerateRotationParams {
  schedule: ScheduleGroup
  startDate: string
  endDate: string
  startMemberIndex?: number
  mode?: 'fill_empty' | 'overwrite'
  existingMap?: Map<string, DutyAssignment> // key: `${shiftId}:${dutyDate}`
}

/**
 * Generate a rotation plan for a schedule group over [startDate, endDate].
 * - `daily`: advances member index on every eligible day (and per shift when multiple shifts exist)
 * - `weekly`: keeps the same member per shift throughout a natural Mon..Sun week, advancing each week
 * - `skipWeekends`: skips Saturday & Sunday completely
 * - `hasBackup`: picks the next member in rotation as backup (if >= 2 members)
 */
export function generateRotationPreview(
  params: GenerateRotationParams,
): Array<AutoGeneratePreviewItem> {
  const {
    schedule,
    startDate,
    endDate,
    startMemberIndex = 0,
    mode = 'fill_empty',
    existingMap = new Map<string, DutyAssignment>(),
  } = params

  const members = [...schedule.members].sort((a, b) => a.sortOrder - b.sortOrder)
  const shifts = [...schedule.shifts].sort((a, b) => a.sortOrder - b.sortOrder)
  if (members.length === 0 || shifts.length === 0) {
    return []
  }

  const dates = listDateRange(startDate, endDate, 180)
  const items: Array<AutoGeneratePreviewItem> = []
  const baseIdx =
    ((Math.trunc(startMemberIndex) % members.length) + members.length) %
    members.length

  let eligibleDayIdx = 0
  let lastWeekStart = ''
  let weekIdx = -1

  for (const date of dates) {
    if (schedule.skipWeekends && isWeekendYmd(date)) {
      continue
    }

    const ws = getWeekStart(date)
    if (ws !== lastWeekStart) {
      lastWeekStart = ws
      weekIdx += 1
    }

    for (let sIdx = 0; sIdx < shifts.length; sIdx++) {
      const shift = shifts[sIdx]
      const step =
        schedule.rotationType === 'weekly'
          ? weekIdx + sIdx
          : eligibleDayIdx * shifts.length + sIdx

      const primaryIdx = (baseIdx + step) % members.length
      const primary = members[primaryIdx]

      let backup: (typeof members)[number] | null = null
      if (schedule.hasBackup && members.length >= 2) {
        const backupIdx = (primaryIdx + 1) % members.length
        backup = members[backupIdx]
      }

      const key = `${shift.id}:${date}`
      const existing = existingMap.get(key)
      let action: 'create' | 'overwrite' | 'skip' = 'create'
      if (existing) {
        action = mode === 'overwrite' ? 'overwrite' : 'skip'
      }

      items.push({
        scheduleId: schedule.id,
        shiftId: shift.id,
        shiftName: shift.name,
        startTime: shift.startTime,
        endTime: shift.endTime,
        dutyDate: date,
        primaryUserId: primary.userid,
        primaryName: primary.userName,
        primaryAvatar: primary.userAvatar,
        backupUserId: backup ? backup.userid : null,
        backupName: backup ? backup.userName : '',
        backupAvatar: backup ? backup.userAvatar : '',
        action,
        existingPrimaryName: existing?.primaryName,
      })
    }

    eligibleDayIdx += 1
  }

  return items
}

/**
 * Resolve currently active on-call responders for one or more schedules at `now`.
 * Handles:
 * - Full-day 00:00-24:00 shifts
 * - Multiple daytime shifts (e.g. 09:00-18:00, 18:00-24:00)
 * - Overnight cross-midnight shifts (e.g. 22:00-08:00 assigned yesterday)
 * If no shift is active at exact current minute (e.g. 03:00 for a 09:00-24:00 CS schedule),
 * falls back to today's earliest upcoming shift (marked with primary/backup) or returns null primary.
 */
export function resolveCurrentOncall(
  schedules: Array<ScheduleGroup>,
  assignments: Array<DutyAssignment>,
  now: Date = new Date(),
): Array<CurrentOncallEntry> {
  const today = todayYmd(now)
  const results: Array<CurrentOncallEntry> = []

  for (const schedule of schedules) {
    if (!schedule.active) continue
    const shiftById = new Map(schedule.shifts.map((s) => [s.id, s]))
    const schedAssignments = assignments.filter(
      (a) => a.scheduleId === schedule.id,
    )

    // 1. Find exact active assignment(s) at `now` (including overnight from yesterday)
    const activeMatches = schedAssignments.filter((a) => {
      const shift = shiftById.get(a.shiftId)
      const st = a.startTime || shift?.startTime || '00:00'
      const et = a.endTime || shift?.endTime || '24:00'
      return isShiftActiveAt(a.dutyDate, st, et, now)
    })

    if (activeMatches.length > 0) {
      // Sort by shift start time for deterministic ordering
      activeMatches.sort((a, b) => {
        const sa = parseTimeToMinutes(
          a.startTime || shiftById.get(a.shiftId)?.startTime || '00:00',
        )
        const sb = parseTimeToMinutes(
          b.startTime || shiftById.get(b.shiftId)?.startTime || '00:00',
        )
        return sa - sb
      })

      for (const match of activeMatches) {
        const shift = shiftById.get(match.shiftId)
        results.push({
          scheduleId: schedule.id,
          scheduleSlug: schedule.slug,
          scheduleName: schedule.name,
          scheduleColor: schedule.color,
          dutyDate: match.dutyDate,
          shiftId: match.shiftId,
          shiftName: match.shiftName || shift?.name || '值班',
          startTime: match.startTime || shift?.startTime || '00:00',
          endTime: match.endTime || shift?.endTime || '24:00',
          assignmentId: match.id,
          primary: {
            userid: match.primaryUserId,
            name: match.primaryName,
            avatar: match.primaryAvatar,
          },
          backup:
            match.backupUserId && match.backupUserId > 0
              ? {
                  userid: match.backupUserId,
                  name: match.backupName,
                  avatar: match.backupAvatar,
                }
              : null,
          note: match.note,
        })
      }
      continue
    }

    // 2. No shift currently active at this exact minute — surface placeholder for the schedule
    const firstShift = schedule.shifts[0]
    results.push({
      scheduleId: schedule.id,
      scheduleSlug: schedule.slug,
      scheduleName: schedule.name,
      scheduleColor: schedule.color,
      dutyDate: today,
      shiftId: firstShift?.id ?? '',
      shiftName: firstShift?.name ?? '',
      startTime: firstShift?.startTime ?? '',
      endTime: firstShift?.endTime ?? '',
      assignmentId: null,
      primary: null,
      backup: null,
      note: '',
    })
  }

  return results
}
