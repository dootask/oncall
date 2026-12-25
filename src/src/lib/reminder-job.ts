import { formatHm, parseTimeToMinutes, todayYmd } from '#/lib/dates'
import { buildOpenAppCard, notifyUser } from '#/lib/dootask-server'
import { listAssignments, listSchedules } from '#/lib/repo/oncall'
import {
  getReminderConfig,
  hasReminderBeenSent,
  markReminderSent,
  setReminderConfig,
} from '#/lib/repo/settings'

export interface ReminderCheckResult {
  due: boolean
  sentCount: number
  reason?: string
}

/**
 * 每分钟定时检查是否需要发送值班提醒卡片：
 * - mode === 'daily'：当服务器当前 HH:MM === dailyTime 时，推送当日全部排班组值班提醒给主/备值班人
 * - mode === 'before_shift'：当某个班次距开始时间 <= minutesBefore 且 >= 0 时，推送该班次提醒
 * - 纯文本加粗标题，不含 emoji，附 .open-micro-app 卡片直达详情
 */
export async function runReminderCheck(
  now: Date = new Date(),
): Promise<ReminderCheckResult> {
  const cfg = getReminderConfig()
  if (!cfg.enabled) {
    return { due: false, sentCount: 0, reason: 'disabled' }
  }

  const today = todayYmd(now)
  const currentHm = formatHm(now)
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const nowIso = now.toISOString()

  const activeScheduleIds = new Set(listSchedules(false).map((s) => s.id))
  const assignments = listAssignments({ startDate: today, endDate: today }).filter(
    (a) => activeScheduleIds.has(a.scheduleId),
  )

  if (assignments.length === 0) {
    return { due: false, sentCount: 0, reason: 'no_assignments_today' }
  }

  let sentCount = 0
  let anyDue = false

  if (cfg.mode === 'daily') {
    if (currentHm !== cfg.dailyTime) {
      return { due: false, sentCount: 0, reason: 'not_daily_time' }
    }
    for (const a of assignments) {
      const dedupKey = `daily:${today}:${a.scheduleId}:${a.shiftId}`
      if (hasReminderBeenSent(dedupKey)) continue
      anyDue = true
      markReminderSent(dedupKey, nowIso)
      const count = await sendShiftReminder(a)
      sentCount += count
    }
  } else {
    for (const a of assignments) {
      const startMin = parseTimeToMinutes(a.startTime || '00:00')
      const diff = startMin - nowMin
      if (diff < 0 || diff > cfg.minutesBefore) continue
      const dedupKey = `before:${today}:${a.scheduleId}:${a.shiftId}`
      if (hasReminderBeenSent(dedupKey)) continue
      anyDue = true
      markReminderSent(dedupKey, nowIso)
      const count = await sendShiftReminder(a)
      sentCount += count
    }
  }

  if (anyDue && sentCount > 0) {
    setReminderConfig({ ...cfg, lastSentAt: nowIso })
  }

  return { due: anyDue, sentCount }
}

async function sendShiftReminder(
  a: {
    scheduleId: string
    scheduleName?: string
    shiftName?: string
    startTime?: string
    endTime?: string
    dutyDate: string
    primaryUserId: number
    primaryName: string
    backupUserId: number | null
    backupName: string
    note: string
  },
  operatorToken: string | null = null,
): Promise<number> {
  const timeRange =
    a.startTime && a.endTime ? `${a.startTime} - ${a.endTime}` : '全天'
  const schedName = a.scheduleName || '值班排班'
  const shiftName = a.shiftName || '值班'

  const buildText = (roleLabel: string) => {
    const lines = [
      `**【值班提醒】${schedName} · ${shiftName}**`,
      `- **值班日期**：${a.dutyDate}`,
      `- **班次时段**：${timeRange}`,
      `- **当前角色**：${roleLabel}`,
      `- **主值班人**：${a.primaryName}`,
    ]
    if (a.backupUserId && a.backupName) {
      lines.push(`- **备值班人**：${a.backupName}`)
    }
    if (a.note) {
      lines.push(`- **班次备注**：${a.note}`)
    }
    lines.push(
      '',
      buildOpenAppCard(
        { tab: 'calendar', date: a.dutyDate, schedule: a.scheduleId },
        '查看值班详情',
      ),
    )
    return lines.join('\n')
  }

  let sent = 0
  if (a.primaryUserId > 0) {
    const ok = await notifyUser(
      a.primaryUserId,
      buildText('主值班人'),
      operatorToken,
    )
    if (ok) sent++
  }
  if (a.backupUserId && a.backupUserId > 0 && a.backupUserId !== a.primaryUserId) {
    const ok = await notifyUser(
      a.backupUserId,
      buildText('备值班人'),
      operatorToken,
    )
    if (ok) sent++
  }
  return sent
}

/** 管理员发送测试值班提醒到自己的 DooTask 对话 */
export async function sendTestReminderToUser(
  userid: number,
  nickname: string,
  operatorToken: string | null,
): Promise<boolean> {
  const today = todayYmd()
  const lines = [
    `**【值班提醒测试】值班排班与轮值中心**`,
    `- **接收成员**：${nickname}`,
    `- **测试日期**：${today}`,
    `- **通道状态**：机器人提醒链路正常`,
    '',
    buildOpenAppCard({ tab: 'calendar', date: today }, '打开值班排班中心'),
  ]
  return notifyUser(userid, lines.join('\n'), operatorToken)
}
