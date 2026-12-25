import {
  badRequest,
  forbidden,
  notFound,
  readJson,
  requireAdmin,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import { getWeekStart, isValidYmd, todayYmd, addDaysYmd } from '#/lib/dates'
import {
  buildOpenAppCard,
  ensureBot,
  notifyUser,
  syncUserSwapBadge,
} from '#/lib/dootask-server'
import {
  buildCsv,
  buildScheduleXlsx,
  consumeShortDownload,
  createShortDownload,
} from '#/lib/downloads'
import { sendTestReminderToUser } from '#/lib/reminder-job'
import {
  approveSwapRequest,
  cancelSwapRequest,
  countPendingSwapsForUser,
  createHandover,
  createSchedule,
  createSwapRequest,
  deleteAssignment,
  deleteHandover,
  deleteSchedule,
  findScheduleByIdOrSlug,
  getAssignmentById,
  getHandoverById,
  getSwapRequestById,
  listAssignments,
  listHandovers,
  listSchedules,
  listSwapRequests,
  previewOrApplyAutoRotation,
  queryCurrentOncall,
  rejectSwapRequest,
  updateHandover,
  updateSchedule,
  upsertAssignment,
} from '#/lib/repo/oncall'
import {
  getBotConfig,
  getReminderConfig,
  setReminderConfig,
} from '#/lib/repo/settings'
import type {
  HandoverItem,
  HandoverStatus,
  ReminderMode,
  RotationType,
  SwapRequestType,
  SwapRole,
} from '#/lib/types'

export function handleHealth(): Response {
  return Response.json({
    ok: true,
    service: 'oncall',
    version: process.env.ONCALL_VERSION || '0.1.0',
    time: new Date().toISOString(),
  })
}

export async function handleMe(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const pendingSwapCount = countPendingSwapsForUser(user.userid)
  const bot = getBotConfig()
  return Response.json({
    user,
    version: process.env.ONCALL_VERSION || '0.1.0',
    pendingSwapCount,
    botReady: Boolean(bot.token),
  })
}

/**
 * 跨插件生态开放接口：GET /apps/oncall/api/current-oncall?schedule=<slug_or_id>&at=<iso>
 * 需要合法的应用令牌（生产环境）或开发环境免鉴权，返回当前生效的主/备值班人与班次信息。
 */
export async function handleCurrentOncall(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const scheduleParam = url.searchParams.get('schedule') || undefined
  const atParam = url.searchParams.get('at')
  let atDate = new Date()
  if (atParam) {
    const parsed = new Date(atParam)
    if (Number.isNaN(parsed.getTime())) {
      return badRequest('参数 at 不是有效的时间格式')
    }
    atDate = parsed
  }

  const res = queryCurrentOncall({ schedule: scheduleParam, at: atDate })
  if (res.notFound) {
    return notFound(`未找到排班组: ${scheduleParam}`)
  }

  return Response.json({
    timestamp: res.timestamp,
    schedule: scheduleParam ?? null,
    items: res.items,
  })
}

// ============================================================
// Schedules
// ============================================================

export async function handleListSchedules(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const includeInactive = url.searchParams.get('includeInactive') === '1'
  return Response.json({
    items: listSchedules(includeInactive && user.isAdmin),
  })
}

export async function handleCreateSchedule(request: Request): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const body = await readJson<{
    slug?: string
    name?: string
    description?: string
    color?: string
    rotationType?: RotationType
    hasBackup?: boolean
    skipWeekends?: boolean
    active?: boolean
    shifts?: Array<{ name: string; startTime: string; endTime: string }>
    members?: Array<{ userid: number; userName: string; userAvatar?: string }>
  }>(request)

  if (!body || !body.name?.trim()) {
    return badRequest('排班组名称不能为空')
  }
  if (!Array.isArray(body.shifts) || body.shifts.length === 0) {
    return badRequest('至少需要配置一个班次模板')
  }

  try {
    const schedule = createSchedule(
      {
        slug: body.slug,
        name: body.name,
        description: body.description,
        color: body.color,
        rotationType: body.rotationType,
        hasBackup: body.hasBackup,
        skipWeekends: body.skipWeekends,
        active: body.active,
        shifts: body.shifts,
        members: Array.isArray(body.members) ? body.members : [],
      },
      admin.userid,
    )
    return Response.json({ schedule }, { status: 201 })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '创建排班组失败')
  }
}

export async function handleUpdateSchedule(
  request: Request,
  id: string,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const body = await readJson<{
    slug?: string
    name?: string
    description?: string
    color?: string
    rotationType?: RotationType
    hasBackup?: boolean
    skipWeekends?: boolean
    active?: boolean
    shifts?: Array<{
      id?: string
      name: string
      startTime: string
      endTime: string
    }>
    members?: Array<{ userid: number; userName: string; userAvatar?: string }>
  }>(request)

  if (!body || !body.name?.trim()) {
    return badRequest('排班组名称不能为空')
  }
  if (!Array.isArray(body.shifts) || body.shifts.length === 0) {
    return badRequest('至少需要保留一个班次模板')
  }

  try {
    const updated = updateSchedule(id, {
      slug: body.slug,
      name: body.name,
      description: body.description,
      color: body.color,
      rotationType: body.rotationType,
      hasBackup: body.hasBackup,
      skipWeekends: body.skipWeekends,
      active: body.active,
      shifts: body.shifts,
      members: Array.isArray(body.members) ? body.members : [],
    })
    if (!updated) return notFound('排班组不存在')
    return Response.json({ schedule: updated })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '更新排班组失败')
  }
}

export async function handleDeleteSchedule(
  request: Request,
  id: string,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const ok = deleteSchedule(id)
  if (!ok) return notFound('排班组不存在')
  return Response.json({ deleted: true })
}

export async function handleAutoGenerate(
  request: Request,
  id: string,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const body = await readJson<{
    startDate?: string
    endDate?: string
    startMemberIndex?: number
    mode?: 'fill_empty' | 'overwrite'
    preview?: boolean
  }>(request)

  if (!body || !body.startDate || !body.endDate) {
    return badRequest('请提供起止日期 startDate 与 endDate')
  }

  try {
    const res = previewOrApplyAutoRotation({
      scheduleId: id,
      startDate: body.startDate,
      endDate: body.endDate,
      startMemberIndex: body.startMemberIndex ?? 0,
      mode: body.mode === 'overwrite' ? 'overwrite' : 'fill_empty',
      preview: Boolean(body.preview),
    })
    return Response.json(res)
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '自动排班失败')
  }
}

// ============================================================
// Assignments
// ============================================================

export async function handleListAssignments(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const today = todayYmd()
  const weekStart = getWeekStart(today)
  const start = url.searchParams.get('start') || weekStart
  const end = url.searchParams.get('end') || addDaysYmd(weekStart, 6)
  const scheduleId = url.searchParams.get('scheduleId') || undefined

  if (!isValidYmd(start) || !isValidYmd(end)) {
    return badRequest('日期参数格式无效（应为 YYYY-MM-DD）')
  }

  const items = listAssignments({ startDate: start, endDate: end, scheduleId })
  return Response.json({ start, end, items })
}

export async function handleUpsertAssignment(
  request: Request,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const body = await readJson<{
    scheduleId?: string
    shiftId?: string
    dutyDate?: string
    primaryUserId?: number
    primaryName?: string
    primaryAvatar?: string
    backupUserId?: number | null
    backupName?: string
    backupAvatar?: string
    note?: string
  }>(request)

  if (
    !body ||
    !body.scheduleId ||
    !body.shiftId ||
    !body.dutyDate ||
    !body.primaryUserId ||
    body.primaryUserId <= 0
  ) {
    return badRequest('缺少排班组、班次、日期或主值班人信息')
  }

  const sched = findScheduleByIdOrSlug(body.scheduleId)
  if (!sched) return notFound('排班组不存在')

  try {
    const assignment = upsertAssignment({
      scheduleId: sched.id,
      shiftId: body.shiftId,
      dutyDate: body.dutyDate,
      primaryUserId: Number(body.primaryUserId),
      primaryName: body.primaryName || `用户#${body.primaryUserId}`,
      primaryAvatar: body.primaryAvatar ?? '',
      backupUserId: body.backupUserId ? Number(body.backupUserId) : null,
      backupName: body.backupName ?? '',
      backupAvatar: body.backupAvatar ?? '',
      note: body.note ?? '',
      source: 'manual',
    })
    return Response.json({ assignment })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '保存排班失败')
  }
}

export async function handleDeleteAssignment(
  request: Request,
  id: string,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const ok = deleteAssignment(id)
  if (!ok) return notFound('排班记录不存在')
  return Response.json({ deleted: true })
}

// ============================================================
// Swaps & Covers
// ============================================================

export async function handleListSwaps(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const status = url.searchParams.get('status') || 'all'
  const mineOnly = url.searchParams.get('mine') === '1'

  const items = listSwapRequests({
    status,
    userid: mineOnly ? user.userid : undefined,
  })
  const pendingForMe = countPendingSwapsForUser(user.userid)
  return Response.json({ items, pendingForMe })
}

export async function handleCreateSwap(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson<{
    type?: SwapRequestType
    sourceAssignmentId?: string
    targetAssignmentId?: string | null
    targetUserId?: number
    targetName?: string
    targetAvatar?: string
    role?: SwapRole
    reason?: string
  }>(request)

  if (
    !body ||
    !body.sourceAssignmentId ||
    !body.targetUserId ||
    body.targetUserId <= 0
  ) {
    return badRequest('请选择原班次和目标同事')
  }

  const source = getAssignmentById(body.sourceAssignmentId)
  if (!source) return notFound('原排班记录不存在')

  const role: SwapRole = body.role === 'backup' ? 'backup' : 'primary'
  const slotOwner =
    role === 'backup' ? source.backupUserId : source.primaryUserId
  if (!user.isAdmin && slotOwner !== user.userid) {
    return forbidden('仅本人值班班次或管理员可发起换班/代班申请')
  }

  try {
    const swap = createSwapRequest({
      type: body.type === 'swap' ? 'swap' : 'cover',
      sourceAssignmentId: source.id,
      targetAssignmentId: body.targetAssignmentId ?? null,
      requesterUserId: user.userid,
      requesterName: user.nickname,
      requesterAvatar: user.avatar ?? '',
      targetUserId: Number(body.targetUserId),
      targetName: body.targetName || `用户#${body.targetUserId}`,
      targetAvatar: body.targetAvatar ?? '',
      role,
      reason: body.reason ?? '',
    })

    const operatorToken = tokenFrom(request)
    const typeLabel = swap.type === 'swap' ? '换班' : '代班'
    const roleLabel = swap.role === 'backup' ? '备值班' : '主值班'
    const lines = [
      `**【${typeLabel}申请】${swap.requesterName} 向您发起${typeLabel}请求**`,
      `- **排班组**：${swap.scheduleName}`,
      `- **原班次**：${swap.sourceDutyDate} ${swap.sourceShiftName}（${roleLabel}）`,
    ]
    if (swap.type === 'swap' && swap.targetDutyDate) {
      lines.push(
        `- **互换班次**：${swap.targetDutyDate} ${swap.targetShiftName ?? ''}`,
      )
    }
    if (swap.reason) {
      lines.push(`- **申请原因**：${swap.reason}`)
    }
    lines.push(
      '',
      buildOpenAppCard(
        { tab: 'swaps', swapId: swap.id },
        `前往处理${typeLabel}申请`,
      ),
    )

    void notifyUser(swap.targetUserId, lines.join('\n'), operatorToken)
    void syncUserSwapBadge(swap.targetUserId)

    return Response.json({ swap }, { status: 201 })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '发起申请失败')
  }
}

export async function handleApproveSwap(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getSwapRequestById(id)
  if (!existing) return notFound('换班/代班申请不存在')
  if (!user.isAdmin && existing.targetUserId !== user.userid) {
    return forbidden('仅目标值班同事或管理员可同意此申请')
  }

  try {
    const swap = approveSwapRequest(id, user.userid, user.isAdmin)
    const operatorToken = tokenFrom(request)
    const typeLabel = swap.type === 'swap' ? '换班' : '代班'
    const lines = [
      `**【${typeLabel}已同意】排班表已自动更新**`,
      `- **排班组**：${swap.scheduleName}`,
      `- **涉及班次**：${swap.sourceDutyDate} ${swap.sourceShiftName}`,
      `- **申请人**：${swap.requesterName} / **确认人**：${swap.targetName}`,
      '',
      buildOpenAppCard(
        { tab: 'calendar', date: swap.sourceDutyDate },
        '查看最新排班表',
      ),
    ]
    const msg = lines.join('\n')

    void notifyUser(swap.requesterUserId, msg, operatorToken)
    if (swap.targetUserId !== swap.requesterUserId) {
      void notifyUser(swap.targetUserId, msg, operatorToken)
    }
    void syncUserSwapBadge(swap.targetUserId)

    return Response.json({
      swap,
      pendingForMe: countPendingSwapsForUser(user.userid),
    })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '审批失败')
  }
}

export async function handleRejectSwap(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getSwapRequestById(id)
  if (!existing) return notFound('换班/代班申请不存在')
  if (!user.isAdmin && existing.targetUserId !== user.userid) {
    return forbidden('仅目标值班同事或管理员可拒绝此申请')
  }

  const body = await readJson<{ reason?: string }>(request)

  try {
    const swap = rejectSwapRequest(
      id,
      user.userid,
      user.isAdmin,
      body?.reason ?? '',
    )
    const operatorToken = tokenFrom(request)
    const typeLabel = swap.type === 'swap' ? '换班' : '代班'
    const lines = [
      `**【${typeLabel}已拒绝】${swap.targetName} 拒绝了您的${typeLabel}申请**`,
      `- **排班组**：${swap.scheduleName}`,
      `- **涉及班次**：${swap.sourceDutyDate} ${swap.sourceShiftName}`,
    ]
    if (swap.decisionNote) {
      lines.push(`- **拒绝说明**：${swap.decisionNote}`)
    }
    lines.push('', buildOpenAppCard({ tab: 'swaps' }, '查看申请详情'))

    void notifyUser(swap.requesterUserId, lines.join('\n'), operatorToken)
    void syncUserSwapBadge(swap.targetUserId)

    return Response.json({
      swap,
      pendingForMe: countPendingSwapsForUser(user.userid),
    })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '操作失败')
  }
}

export async function handleCancelSwap(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getSwapRequestById(id)
  if (!existing) return notFound('换班/代班申请不存在')
  if (!user.isAdmin && existing.requesterUserId !== user.userid) {
    return forbidden('仅发起人或管理员可撤回此申请')
  }

  try {
    const swap = cancelSwapRequest(id, user.userid, user.isAdmin)
    void syncUserSwapBadge(swap.targetUserId)
    return Response.json({
      swap,
      pendingForMe: countPendingSwapsForUser(user.userid),
    })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '撤回失败')
  }
}

// ============================================================
// Handovers
// ============================================================

export async function handleListHandovers(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const scheduleId = url.searchParams.get('scheduleId') || undefined
  return Response.json({ items: listHandovers(scheduleId) })
}

export async function handleCreateHandover(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson<{
    scheduleId?: string
    assignmentId?: string | null
    dutyDate?: string
    shiftName?: string
    status?: HandoverStatus
    summary?: string
    items?: Array<{ id?: string; title: string; detail?: string; done?: boolean }>
  }>(request)

  if (!body || !body.scheduleId || !body.dutyDate || !body.summary?.trim()) {
    return badRequest('请填写排班组、值班日期与交接摘要')
  }

  const sched = findScheduleByIdOrSlug(body.scheduleId)
  if (!sched) return notFound('排班组不存在')

  const validStatus: HandoverStatus =
    body.status === 'warning' || body.status === 'followup'
      ? body.status
      : 'normal'

  try {
    const handover = createHandover({
      scheduleId: sched.id,
      assignmentId: body.assignmentId ?? null,
      dutyDate: body.dutyDate,
      shiftName: body.shiftName ?? '',
      authorUserId: user.userid,
      authorName: user.nickname,
      authorAvatar: user.avatar ?? '',
      status: validStatus,
      summary: body.summary,
      items: Array.isArray(body.items) ? body.items : [],
    })
    return Response.json({ handover }, { status: 201 })
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : '创建交接单失败')
  }
}

export async function handleUpdateHandover(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getHandoverById(id)
  if (!existing) return notFound('交接单不存在')

  const body = await readJson<{
    status?: HandoverStatus
    summary?: string
    items?: Array<HandoverItem>
  }>(request)

  if (!body) return badRequest('请求体格式错误')

  const updated = updateHandover(id, {
    status: body.status,
    summary: body.summary,
    items: body.items,
  })
  return Response.json({ handover: updated })
}

export async function handleDeleteHandover(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getHandoverById(id)
  if (!existing) return notFound('交接单不存在')
  if (!user.isAdmin && existing.authorUserId !== user.userid) {
    return forbidden('仅创建人或管理员可删除此交接单')
  }

  deleteHandover(id)
  return Response.json({ deleted: true })
}

// ============================================================
// Excel (.xlsx) / CSV Export (short-lived download token, never token in URL)
// ============================================================

export async function handleSignDownload(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const body = await readJson<{
    start?: string
    end?: string
    scheduleId?: string
    format?: 'xlsx' | 'csv'
  }>(request)

  const formatParam = body?.format ?? url.searchParams.get('format')
  const format: 'xlsx' | 'csv' = formatParam === 'csv' ? 'csv' : 'xlsx'

  const today = todayYmd()
  const ws = getWeekStart(today)
  const start = body?.start && isValidYmd(body.start) ? body.start : ws
  const end =
    body?.end && isValidYmd(body.end) ? body.end : addDaysYmd(ws, 13)
  const scheduleId = body?.scheduleId || undefined

  const rows = listAssignments({ startDate: start, endDate: end, scheduleId })

  if (format === 'csv') {
    const csv = buildCsv(
      [
        '日期',
        '排班组',
        '班次',
        '班次时段',
        '主值班人',
        '备值班人',
        '来源',
        '备注',
      ],
      rows.map((r) => [
        r.dutyDate,
        r.scheduleName ?? '',
        r.shiftName ?? '',
        r.startTime && r.endTime ? `${r.startTime}-${r.endTime}` : '',
        r.primaryName,
        r.backupName || '-',
        r.source === 'auto'
          ? '自动轮转'
          : r.source === 'swap'
            ? '换班/代班'
            : '手动调整',
        r.note,
      ]),
    )

    const filename = `oncall-schedule-${start}_${end}.csv`
    const token = createShortDownload({
      filename,
      contentType: 'text/csv; charset=utf-8',
      content: csv,
    })

    return Response.json({
      downloadUrl: `/apps/oncall/api/downloads/${token}`,
      filename,
      format: 'csv',
      expiresIn: 60,
    })
  }

  const buffer = await buildScheduleXlsx(rows)
  const filename = `oncall-schedule-${start}_${end}.xlsx`
  const token = createShortDownload({
    filename,
    contentType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    content: buffer,
  })

  return Response.json({
    downloadUrl: `/apps/oncall/api/downloads/${token}`,
    filename,
    format: 'xlsx',
    expiresIn: 60,
  })
}

export function handleConsumeDownload(token: string): Response {
  const payload = consumeShortDownload(token)
  if (!payload) {
    return notFound('下载链接无效或已过期')
  }
  const body =
    typeof payload.content === 'string'
      ? payload.content
      : new Uint8Array(payload.content)
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': payload.contentType,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(payload.filename)}"`,
      'Cache-Control': 'no-store',
    },
  })
}

// ============================================================
// Reminder Settings
// ============================================================

export async function handleGetReminderSettings(
  request: Request,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const config = getReminderConfig()
  const bot = getBotConfig()
  return Response.json({ config, botReady: Boolean(bot.token) })
}

export async function handleSaveReminderSettings(
  request: Request,
): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const body = await readJson<{
    enabled?: boolean
    mode?: ReminderMode
    dailyTime?: string
    minutesBefore?: number
  }>(request)

  if (!body) return badRequest('请求体格式错误')

  const prev = getReminderConfig()
  const next = setReminderConfig({
    enabled: Boolean(body.enabled),
    mode: body.mode === 'before_shift' ? 'before_shift' : 'daily',
    dailyTime: body.dailyTime || prev.dailyTime,
    minutesBefore: Number(body.minutesBefore ?? prev.minutesBefore),
    lastSentAt: prev.lastSentAt,
  })

  if (next.enabled) {
    await ensureBot(tokenFrom(request)).catch(() => null)
  }
  const bot = getBotConfig()
  return Response.json({ config: next, botReady: Boolean(bot.token) })
}

export async function handleTestReminder(request: Request): Promise<Response> {
  const admin = await requireAdmin(request)
  if (admin instanceof Response) return admin

  const token = tokenFrom(request)
  const sent = await sendTestReminderToUser(admin.userid, admin.nickname, token)
  const bot = getBotConfig()
  return Response.json({ sent, botReady: Boolean(bot.token) })
}
