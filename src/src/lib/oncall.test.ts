import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isShiftActiveAt, isWeekendYmd } from '#/lib/dates'
import { resetDbForTesting } from '#/lib/db'
import {
  setBadgeSetterForTesting,
  setNotifySenderForTesting,
  setTokenVerifierForTesting,
} from '#/lib/dootask-server'
import {
  handleApproveSwap,
  handleAutoGenerate,
  handleConsumeDownload,
  handleCreateSchedule,
  handleCreateSwap,
  handleCurrentOncall,
  handleGetReminderSettings,
  handleSignDownload,
  handleUpsertAssignment,
} from '#/lib/handlers/oncall'
import { runReminderCheck } from '#/lib/reminder-job'
import {
  approveSwapRequest,
  countPendingSwapsForUser,
  createSchedule,
  createSwapRequest,
  getAssignmentById,
  listAssignments,
  previewOrApplyAutoRotation,
  queryCurrentOncall,
  upsertAssignment,
} from '#/lib/repo/oncall'
import { setReminderConfig } from '#/lib/repo/settings'
import { generateRotationPreview, resolveCurrentOncall } from '#/lib/rotation'

function makeRequest(
  url: string,
  options?: { method?: string; token?: string; body?: unknown },
): Request {
  const headers = new Headers()
  if (options?.token) {
    headers.set('Authorization', `Bearer ${options.token}`)
  }
  if (options?.body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }
  return new Request(url, {
    method: options?.method ?? 'GET',
    headers,
    body:
      options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
}

const ADMIN_TOKEN = 'dta_admin_test'
const MEMBER_A_TOKEN = 'dta_member_a'
const MEMBER_B_TOKEN = 'dta_member_b'
const MEMBER_C_TOKEN = 'dta_member_c'

describe('oncall core business logic', () => {
  const prevNodeEnv = process.env.NODE_ENV
  const sentNotifications: Array<{ userid: number; text: string }> = []
  const badgeUpdates: Array<{ userid: number; count: number }> = []

  beforeEach(() => {
    resetDbForTesting()
    sentNotifications.length = 0
    badgeUpdates.length = 0
    process.env.NODE_ENV = 'production'

    setTokenVerifierForTesting(async (token) => {
      if (token === ADMIN_TOKEN) {
        return {
          userid: 1,
          nickname: '管理员',
          identity: ['admin'],
        }
      }
      if (token === MEMBER_A_TOKEN) {
        return { userid: 101, nickname: '张三', identity: [] }
      }
      if (token === MEMBER_B_TOKEN) {
        return { userid: 102, nickname: '李四', identity: [] }
      }
      if (token === MEMBER_C_TOKEN) {
        return { userid: 103, nickname: '王五', identity: [] }
      }
      return null
    })

    setNotifySenderForTesting(async (userid, text) => {
      sentNotifications.push({ userid, text })
      return true
    })

    setBadgeSetterForTesting(async (userid, count) => {
      badgeUpdates.push({ userid, count })
    })
  })

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv
    setTokenVerifierForTesting(null)
    setNotifySenderForTesting(null)
    setBadgeSetterForTesting(null)
  })

  it('auto-rotates weekly with backup and respects fill_empty vs overwrite', () => {
    const sched = createSchedule(
      {
        slug: 'sre-weekly',
        name: 'SRE On-Call',
        rotationType: 'weekly',
        hasBackup: true,
        skipWeekends: false,
        shifts: [{ name: '全天', startTime: '00:00', endTime: '24:00' }],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
          { userid: 103, userName: '王五' },
        ],
      },
      1,
    )

    // Pre-populate one day manually
    upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-05-04', // Monday
      primaryUserId: 103,
      primaryName: '王五',
      source: 'manual',
    })

    // 2 weeks: Mon 2026-05-04 to Sun 2026-05-17 (14 days)
    const preview = previewOrApplyAutoRotation({
      scheduleId: sched.id,
      startDate: '2026-05-04',
      endDate: '2026-05-17',
      startMemberIndex: 0,
      mode: 'fill_empty',
      preview: true,
    })

    expect(preview.items).toHaveLength(14)
    expect(preview.skipped).toBe(1)
    expect(preview.created).toBe(13)
    expect(preview.overwritten).toBe(0)

    // Week 1 (May 4-10): primary 101, backup 102; Week 2 (May 11-17): primary 102, backup 103
    expect(preview.items[1].primaryUserId).toBe(101)
    expect(preview.items[1].backupUserId).toBe(102)
    expect(preview.items[7].primaryUserId).toBe(102)
    expect(preview.items[7].backupUserId).toBe(103)

    // Apply fill_empty: manual day should remain 103
    previewOrApplyAutoRotation({
      scheduleId: sched.id,
      startDate: '2026-05-04',
      endDate: '2026-05-17',
      startMemberIndex: 0,
      mode: 'fill_empty',
      preview: false,
    })
    const afterFill = listAssignments({
      startDate: '2026-05-04',
      endDate: '2026-05-04',
      scheduleId: sched.id,
    })
    expect(afterFill[0].primaryUserId).toBe(103)

    // Apply overwrite: manual day should become 101
    const ov = previewOrApplyAutoRotation({
      scheduleId: sched.id,
      startDate: '2026-05-04',
      endDate: '2026-05-10',
      startMemberIndex: 0,
      mode: 'overwrite',
      preview: false,
    })
    expect(ov.overwritten).toBe(7)
    const afterOv = listAssignments({
      startDate: '2026-05-04',
      endDate: '2026-05-04',
      scheduleId: sched.id,
    })
    expect(afterOv[0].primaryUserId).toBe(101)
    expect(afterOv[0].backupUserId).toBe(102)
  })

  it('skips weekends in daily multi-shift rotation', () => {
    const sched = createSchedule(
      {
        slug: 'cs-weekday',
        name: '客服排班',
        rotationType: 'daily',
        hasBackup: false,
        skipWeekends: true,
        shifts: [
          { name: '早班', startTime: '09:00', endTime: '18:00' },
          { name: '晚班', startTime: '18:00', endTime: '24:00' },
        ],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
          { userid: 103, userName: '王五' },
        ],
      },
      1,
    )

    // 2026-05-08 (Fri) to 2026-05-11 (Mon): Sat 09 and Sun 10 must be skipped
    const items = generateRotationPreview({
      schedule: sched,
      startDate: '2026-05-08',
      endDate: '2026-05-11',
      startMemberIndex: 0,
      mode: 'fill_empty',
    })

    expect(items).toHaveLength(4) // 2 weekdays * 2 shifts
    expect(items.every((it) => !isWeekendYmd(it.dutyDate))).toBe(true)
    expect(items[0].dutyDate).toBe('2026-05-08')
    expect(items[0].primaryUserId).toBe(101)
    expect(items[1].primaryUserId).toBe(102)
    expect(items[2].dutyDate).toBe('2026-05-11')
    expect(items[2].primaryUserId).toBe(103)
    expect(items[3].primaryUserId).toBe(101)
  })

  it('resolves current on-call accurately including overnight cross-midnight shifts', () => {
    // Overnight shift 22:00 - 08:00 assigned on 2026-05-10
    expect(
      isShiftActiveAt('2026-05-10', '22:00', '08:00', new Date(2026, 4, 10, 23, 30)),
    ).toBe(true)
    expect(
      isShiftActiveAt('2026-05-10', '22:00', '08:00', new Date(2026, 4, 11, 3, 15)),
    ).toBe(true)
    expect(
      isShiftActiveAt('2026-05-10', '22:00', '08:00', new Date(2026, 4, 11, 8, 0)),
    ).toBe(false)

    const sched = createSchedule(
      {
        slug: 'night-ops',
        name: '夜间值守',
        rotationType: 'daily',
        hasBackup: true,
        skipWeekends: false,
        shifts: [{ name: '夜班', startTime: '22:00', endTime: '08:00' }],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
        ],
      },
      1,
    )

    upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-05-10',
      primaryUserId: 101,
      primaryName: '张三',
      backupUserId: 102,
      backupName: '李四',
    })

    // Query at 2026-05-11 02:30 (cross-midnight from 2026-05-10)
    const res = queryCurrentOncall({
      schedule: 'night-ops',
      at: new Date(2026, 4, 11, 2, 30),
    })
    expect(res.notFound).toBeUndefined()
    expect(res.items).toHaveLength(1)
    expect(res.items[0].dutyDate).toBe('2026-05-10')
    expect(res.items[0].primary?.userid).toBe(101)
    expect(res.items[0].backup?.userid).toBe(102)

    // Direct pure resolver check for inactive daytime hour
    const inactive = resolveCurrentOncall(
      [sched],
      listAssignments({ startDate: '2026-05-10', endDate: '2026-05-11' }),
      new Date(2026, 4, 11, 14, 0),
    )
    expect(inactive[0].primary).toBeNull()
  })

  it('executes swap and cover approvals atomically and syncs pending badges', async () => {
    const sched = createSchedule(
      {
        slug: 'ops-swap',
        name: '运维轮值',
        rotationType: 'daily',
        hasBackup: true,
        skipWeekends: false,
        shifts: [{ name: '全天', startTime: '00:00', endTime: '24:00' }],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
          { userid: 103, userName: '王五' },
        ],
      },
      1,
    )

    const a1 = upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-06-01',
      primaryUserId: 101,
      primaryName: '张三',
      backupUserId: 103,
      backupName: '王五',
    })
    const a2 = upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-06-02',
      primaryUserId: 102,
      primaryName: '李四',
      backupUserId: 103,
      backupName: '王五',
    })

    // 1. Atomic Swap (101 <-> 102)
    const swapReq = createSwapRequest({
      type: 'swap',
      sourceAssignmentId: a1.id,
      targetAssignmentId: a2.id,
      requesterUserId: 101,
      requesterName: '张三',
      targetUserId: 102,
      targetName: '李四',
      role: 'primary',
      reason: '周二出差互换',
    })

    expect(countPendingSwapsForUser(102)).toBe(1)

    // Non-target cannot approve
    expect(() => approveSwapRequest(swapReq.id, 103, false)).toThrow()

    // Target approves via HTTP handler (also triggers notification & badge sync)
    const approveRes = await handleApproveSwap(
      makeRequest(`http://localhost/apps/oncall/api/swaps/${swapReq.id}/approve`, {
        method: 'POST',
        token: MEMBER_B_TOKEN,
      }),
      swapReq.id,
    )
    expect(approveRes.status).toBe(200)

    const updatedA1 = getAssignmentById(a1.id)!
    const updatedA2 = getAssignmentById(a2.id)!
    expect(updatedA1.primaryUserId).toBe(102)
    expect(updatedA1.source).toBe('swap')
    expect(updatedA2.primaryUserId).toBe(101)
    expect(updatedA2.source).toBe('swap')
    expect(countPendingSwapsForUser(102)).toBe(0)
    expect(badgeUpdates.some((b) => b.userid === 102 && b.count === 0)).toBe(true)

    // 2. Cover (101 asks 103 to cover a2)
    const coverReq = createSwapRequest({
      type: 'cover',
      sourceAssignmentId: a2.id,
      requesterUserId: 101,
      requesterName: '张三',
      targetUserId: 103,
      targetName: '王五',
      role: 'primary',
      reason: '请假代班',
    })
    approveSwapRequest(coverReq.id, 103, false)
    expect(getAssignmentById(a2.id)!.primaryUserId).toBe(103)
  })

  it('enforces authentication and role permissions on API handlers', async () => {
    // 1. Missing token in production -> 401
    const unauth = await handleCurrentOncall(
      makeRequest('http://localhost/apps/oncall/api/current-oncall'),
    )
    expect(unauth.status).toBe(401)

    // 2. Non-admin cannot create schedule, auto-generate, upsert assignment, or read reminder settings -> 403
    const createSchedRes = await handleCreateSchedule(
      makeRequest('http://localhost/apps/oncall/api/schedules', {
        method: 'POST',
        token: MEMBER_A_TOKEN,
        body: {
          name: 'Test',
          shifts: [{ name: 'All', startTime: '00:00', endTime: '24:00' }],
        },
      }),
    )
    expect(createSchedRes.status).toBe(403)

    const autoGenRes = await handleAutoGenerate(
      makeRequest('http://localhost/apps/oncall/api/schedules/x/auto-generate', {
        method: 'POST',
        token: MEMBER_A_TOKEN,
        body: { startDate: '2026-06-01', endDate: '2026-06-07' },
      }),
      'x',
    )
    expect(autoGenRes.status).toBe(403)

    const upsertRes = await handleUpsertAssignment(
      makeRequest('http://localhost/apps/oncall/api/assignments', {
        method: 'PUT',
        token: MEMBER_A_TOKEN,
        body: {},
      }),
    )
    expect(upsertRes.status).toBe(403)

    const remRes = await handleGetReminderSettings(
      makeRequest('http://localhost/apps/oncall/api/settings/reminder', {
        token: MEMBER_A_TOKEN,
      }),
    )
    expect(remRes.status).toBe(403)

    // 3. Non-owner member cannot initiate swap for someone else's shift -> 403
    const sched = createSchedule(
      {
        slug: 'perm-test',
        name: '权限测试组',
        shifts: [{ name: '全天', startTime: '00:00', endTime: '24:00' }],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
        ],
      },
      1,
    )
    const asgn = upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-06-05',
      primaryUserId: 101,
      primaryName: '张三',
    })

    const forbiddenSwap = await handleCreateSwap(
      makeRequest('http://localhost/apps/oncall/api/swaps', {
        method: 'POST',
        token: MEMBER_B_TOKEN, // 102 trying to swap 101's shift
        body: {
          type: 'cover',
          sourceAssignmentId: asgn.id,
          targetUserId: 103,
          targetName: '王五',
          role: 'primary',
        },
      }),
    )
    expect(forbiddenSwap.status).toBe(403)

    // 4. Authenticated user querying unknown schedule on /api/current-oncall -> 404
    const notFoundRes = await handleCurrentOncall(
      makeRequest(
        'http://localhost/apps/oncall/api/current-oncall?schedule=does-not-exist',
        { token: MEMBER_A_TOKEN },
      ),
    )
    expect(notFoundRes.status).toBe(404)
  })

  it('sends deduplicated bot reminders with open-micro-app card and no emoji', async () => {
    const sched = createSchedule(
      {
        slug: 'rem-ops',
        name: '运维值班',
        shifts: [{ name: '早班', startTime: '09:00', endTime: '18:00' }],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
        ],
      },
      1,
    )

    upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-06-10',
      primaryUserId: 101,
      primaryName: '张三',
      backupUserId: 102,
      backupName: '李四',
    })

    setReminderConfig({
      enabled: true,
      mode: 'before_shift',
      dailyTime: '08:30',
      minutesBefore: 30,
      lastSentAt: null,
    })

    // 08:30 is 30 minutes before 09:00 -> should trigger for both primary & backup
    const r1 = await runReminderCheck(new Date(2026, 5, 10, 8, 30))
    expect(r1.due).toBe(true)
    expect(r1.sentCount).toBe(2)
    expect(sentNotifications).toHaveLength(2)
    expect(sentNotifications[0].text).toContain('**【值班提醒】')
    expect(sentNotifications[0].text).toContain('class="open-micro-app"')

    // Running again at 08:35 should be deduplicated
    const r2 = await runReminderCheck(new Date(2026, 5, 10, 8, 35))
    expect(r2.due).toBe(false)
    expect(r2.sentCount).toBe(0)
  })

  it('exports a valid .xlsx workbook with PK zip header and two sheets (排班明细 + 值班统计汇总)', async () => {
    const sched = createSchedule(
      {
        slug: 'xlsx-ops',
        name: '线上运维 On-Call',
        shifts: [{ name: '全天值守', startTime: '00:00', endTime: '24:00' }],
        members: [
          { userid: 101, userName: '张三' },
          { userid: 102, userName: '李四' },
        ],
      },
      1,
    )

    upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-07-01',
      primaryUserId: 101,
      primaryName: '张三',
      backupUserId: 102,
      backupName: '李四',
      note: '发版窗口',
      source: 'auto',
    })
    upsertAssignment({
      scheduleId: sched.id,
      shiftId: sched.shifts[0].id,
      dutyDate: '2026-07-02',
      primaryUserId: 101,
      primaryName: '张三',
      backupUserId: 102,
      backupName: '李四',
      source: 'manual',
    })

    // 1. Default export returns signed .xlsx download
    const signRes = await handleSignDownload(
      makeRequest('http://localhost/apps/oncall/api/downloads/sign', {
        method: 'POST',
        token: MEMBER_A_TOKEN,
        body: { start: '2026-07-01', end: '2026-07-02', scheduleId: sched.id },
      }),
    )
    expect(signRes.status).toBe(200)
    const signJson = (await signRes.json()) as {
      downloadUrl: string
      filename: string
      format: string
    }
    expect(signJson.format).toBe('xlsx')
    expect(signJson.filename).toBe('oncall-schedule-2026-07-01_2026-07-02.xlsx')

    const token = signJson.downloadUrl.split('/').pop()!
    const dlRes = handleConsumeDownload(token)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )

    const buf = Buffer.from(await dlRes.arrayBuffer())
    // Verify PK zip signature (0x50 0x4b)
    expect(buf[0]).toBe(0x50)
    expect(buf[1]).toBe(0x4b)

    // Parse with SheetJS and verify both sheets & aggregated counts
    const mod = (await import('xlsx')) as unknown as Record<string, unknown>
    const XLSX = (mod.default ?? mod) as typeof import('xlsx')
    const wb = XLSX.read(buf, { type: 'buffer' })
    expect(wb.SheetNames).toEqual(['排班明细', '值班统计汇总'])

    const detailRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets['排班明细'],
    )
    expect(detailRows).toHaveLength(2)
    expect(detailRows[0]['日期']).toBe('2026-07-01')
    expect(detailRows[0]['主值班人']).toBe('张三')
    expect(detailRows[0]['备值班人']).toBe('李四')
    expect(detailRows[0]['备注']).toBe('发版窗口')

    const summaryRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets['值班统计汇总'],
    )
    expect(summaryRows).toHaveLength(2)
    const zhang = summaryRows.find((r) => r['成员'] === '张三')
    const li = summaryRows.find((r) => r['成员'] === '李四')
    expect(zhang?.['主值班次数']).toBe(2)
    expect(zhang?.['备值班次数']).toBe(0)
    expect(zhang?.['合计次数']).toBe(2)
    expect(li?.['主值班次数']).toBe(0)
    expect(li?.['备值班次数']).toBe(2)
    expect(li?.['合计次数']).toBe(2)

    // 2. Backwards-compatible ?format=csv still works
    const csvSign = await handleSignDownload(
      makeRequest('http://localhost/apps/oncall/api/downloads/sign?format=csv', {
        method: 'POST',
        token: MEMBER_A_TOKEN,
        body: { start: '2026-07-01', end: '2026-07-02', scheduleId: sched.id },
      }),
    )
    const csvJson = (await csvSign.json()) as {
      downloadUrl: string
      filename: string
      format: string
    }
    expect(csvJson.format).toBe('csv')
    expect(csvJson.filename.endsWith('.csv')).toBe(true)
  })
})
