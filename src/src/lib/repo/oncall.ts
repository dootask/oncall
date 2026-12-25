import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import { addDaysYmd, isValidTimeStr, isValidYmd, todayYmd } from '#/lib/dates'
import { generateRotationPreview, resolveCurrentOncall } from '#/lib/rotation'
import type {
  AssignmentSource,
  AutoGeneratePreviewItem,
  CurrentOncallEntry,
  DutyAssignment,
  HandoverItem,
  HandoverRecord,
  HandoverStatus,
  RotationMember,
  RotationType,
  ScheduleGroup,
  ShiftTemplate,
  SwapRequestRecord,
  SwapRequestStatus,
  SwapRequestType,
  SwapRole,
} from '#/lib/types'

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`
}

function slugify(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || `group-${crypto.randomBytes(3).toString('hex')}`
}

interface RawScheduleRow {
  id: string
  slug: string
  name: string
  description: string
  color: string
  rotation_type: string
  has_backup: number
  skip_weekends: number
  active: number
  created_by: number | null
  created_at: string
  updated_at: string
}

interface RawShiftRow {
  id: string
  schedule_id: string
  name: string
  start_time: string
  end_time: string
  sort_order: number
}

interface RawMemberRow {
  id: string
  schedule_id: string
  userid: number
  user_name: string
  user_avatar: string
  sort_order: number
}

interface RawAssignmentRow {
  id: string
  schedule_id: string
  schedule_name?: string
  schedule_slug?: string
  schedule_color?: string
  shift_id: string
  shift_name?: string
  start_time?: string
  end_time?: string
  duty_date: string
  primary_userid: number
  primary_name: string
  primary_avatar: string
  backup_userid: number | null
  backup_name: string
  backup_avatar: string
  note: string
  source: string
  created_at: string
  updated_at: string
}

function mapAssignment(r: RawAssignmentRow): DutyAssignment {
  return {
    id: r.id,
    scheduleId: r.schedule_id,
    scheduleName: r.schedule_name,
    scheduleSlug: r.schedule_slug,
    scheduleColor: r.schedule_color,
    shiftId: r.shift_id,
    shiftName: r.shift_name,
    startTime: r.start_time,
    endTime: r.end_time,
    dutyDate: r.duty_date,
    primaryUserId: r.primary_userid,
    primaryName: r.primary_name,
    primaryAvatar: r.primary_avatar,
    backupUserId: r.backup_userid,
    backupName: r.backup_name,
    backupAvatar: r.backup_avatar,
    note: r.note,
    source: (r.source as AssignmentSource) || 'manual',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

export function listSchedules(includeInactive = false): Array<ScheduleGroup> {
  const db = getDb()
  const rows = (
    includeInactive
      ? db.prepare('SELECT * FROM schedules ORDER BY created_at ASC').all()
      : db
          .prepare(
            'SELECT * FROM schedules WHERE active = 1 ORDER BY created_at ASC',
          )
          .all()
  ) as Array<RawScheduleRow>

  const shiftRows = db
    .prepare('SELECT * FROM shift_templates ORDER BY sort_order ASC')
    .all() as Array<RawShiftRow>
  const memberRows = db
    .prepare('SELECT * FROM rotation_members ORDER BY sort_order ASC')
    .all() as Array<RawMemberRow>

  const shiftsBySched = new Map<string, Array<ShiftTemplate>>()
  for (const s of shiftRows) {
    const arr = shiftsBySched.get(s.schedule_id) ?? []
    arr.push({
      id: s.id,
      scheduleId: s.schedule_id,
      name: s.name,
      startTime: s.start_time,
      endTime: s.end_time,
      sortOrder: s.sort_order,
    })
    shiftsBySched.set(s.schedule_id, arr)
  }

  const membersBySched = new Map<string, Array<RotationMember>>()
  for (const m of memberRows) {
    const arr = membersBySched.get(m.schedule_id) ?? []
    arr.push({
      id: m.id,
      scheduleId: m.schedule_id,
      userid: m.userid,
      userName: m.user_name,
      userAvatar: m.user_avatar,
      sortOrder: m.sort_order,
    })
    membersBySched.set(m.schedule_id, arr)
  }

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    color: r.color,
    rotationType: r.rotation_type === 'daily' ? 'daily' : 'weekly',
    hasBackup: Boolean(r.has_backup),
    skipWeekends: Boolean(r.skip_weekends),
    active: Boolean(r.active),
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    shifts: shiftsBySched.get(r.id) ?? [],
    members: membersBySched.get(r.id) ?? [],
  }))
}

export function findScheduleByIdOrSlug(
  idOrSlug: string,
): ScheduleGroup | null {
  const all = listSchedules(true)
  return (
    all.find((s) => s.id === idOrSlug || s.slug === idOrSlug) ?? null
  )
}

export interface UpsertScheduleInput {
  slug?: string
  name: string
  description?: string
  color?: string
  rotationType?: RotationType
  hasBackup?: boolean
  skipWeekends?: boolean
  active?: boolean
  shifts: Array<{
    id?: string
    name: string
    startTime: string
    endTime: string
  }>
  members: Array<{
    userid: number
    userName: string
    userAvatar?: string
  }>
}

export function createSchedule(
  input: UpsertScheduleInput,
  createdBy: number,
): ScheduleGroup {
  const db = getDb()
  const now = new Date().toISOString()
  const id = newId('sched')
  let slug = slugify(input.slug || input.name)

  // Ensure unique slug
  const exists = db
    .prepare('SELECT 1 FROM schedules WHERE slug = ?')
    .get(slug)
  if (exists) {
    slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`
  }

  const shifts = input.shifts.filter(
    (s) => s.name.trim() && isValidTimeStr(s.startTime) && isValidTimeStr(s.endTime),
  )
  if (shifts.length === 0) {
    throw new Error('至少需要配置一个有效的班次模板')
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO schedules (
        id, slug, name, description, color, rotation_type,
        has_backup, skip_weekends, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      slug,
      input.name.trim(),
      (input.description ?? '').trim(),
      input.color?.trim() || '#84c56a',
      input.rotationType === 'daily' ? 'daily' : 'weekly',
      input.hasBackup ? 1 : 0,
      input.skipWeekends ? 1 : 0,
      input.active === false ? 0 : 1,
      createdBy,
      now,
      now,
    )

    const insShift = db.prepare(
      `INSERT INTO shift_templates (id, schedule_id, name, start_time, end_time, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    shifts.forEach((s, idx) => {
      insShift.run(
        newId('shift'),
        id,
        s.name.trim(),
        s.startTime,
        s.endTime,
        idx,
      )
    })

    const insMember = db.prepare(
      `INSERT OR IGNORE INTO rotation_members (id, schedule_id, userid, user_name, user_avatar, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    const seen = new Set<number>()
    let order = 0
    for (const m of input.members) {
      if (!Number.isInteger(m.userid) || m.userid <= 0 || seen.has(m.userid)) {
        continue
      }
      seen.add(m.userid)
      insMember.run(
        newId('mem'),
        id,
        m.userid,
        m.userName.trim() || `用户#${m.userid}`,
        m.userAvatar ?? '',
        order++,
      )
    }
  })

  tx()
  return findScheduleByIdOrSlug(id)!
}

export function updateSchedule(
  id: string,
  input: UpsertScheduleInput,
): ScheduleGroup | null {
  const db = getDb()
  const existing = findScheduleByIdOrSlug(id)
  if (!existing) return null

  const now = new Date().toISOString()
  const nextSlug = input.slug ? slugify(input.slug) : existing.slug
  const conflict = db
    .prepare('SELECT id FROM schedules WHERE slug = ? AND id != ?')
    .get(nextSlug, existing.id)
  if (conflict) {
    throw new Error('排班组标识（slug）已存在，请更换')
  }

  const shifts = input.shifts.filter(
    (s) => s.name.trim() && isValidTimeStr(s.startTime) && isValidTimeStr(s.endTime),
  )
  if (shifts.length === 0) {
    throw new Error('至少需要保留一个有效的班次模板')
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE schedules SET
        slug = ?, name = ?, description = ?, color = ?,
        rotation_type = ?, has_backup = ?, skip_weekends = ?, active = ?,
        updated_at = ?
       WHERE id = ?`,
    ).run(
      nextSlug,
      input.name.trim(),
      (input.description ?? '').trim(),
      input.color?.trim() || existing.color,
      input.rotationType === 'daily' ? 'daily' : 'weekly',
      input.hasBackup ? 1 : 0,
      input.skipWeekends ? 1 : 0,
      input.active === false ? 0 : 1,
      now,
      existing.id,
    )

    // Preserve existing shift IDs where possible so assignments stay linked
    const existingShiftIds = new Set(existing.shifts.map((s) => s.id))
    const keepIds = new Set<string>()

    const updShift = db.prepare(
      `UPDATE shift_templates SET name = ?, start_time = ?, end_time = ?, sort_order = ?
       WHERE id = ? AND schedule_id = ?`,
    )
    const insShift = db.prepare(
      `INSERT INTO shift_templates (id, schedule_id, name, start_time, end_time, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )

    shifts.forEach((s, idx) => {
      if (s.id && existingShiftIds.has(s.id)) {
        keepIds.add(s.id)
        updShift.run(s.name.trim(), s.startTime, s.endTime, idx, s.id, existing.id)
      } else {
        const sid = newId('shift')
        keepIds.add(sid)
        insShift.run(sid, existing.id, s.name.trim(), s.startTime, s.endTime, idx)
      }
    })

    for (const oldId of existingShiftIds) {
      if (!keepIds.has(oldId)) {
        db.prepare('DELETE FROM shift_templates WHERE id = ?').run(oldId)
      }
    }

    // Replace rotation members with new ordering
    db.prepare('DELETE FROM rotation_members WHERE schedule_id = ?').run(
      existing.id,
    )
    const insMember = db.prepare(
      `INSERT INTO rotation_members (id, schedule_id, userid, user_name, user_avatar, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    const seen = new Set<number>()
    let order = 0
    for (const m of input.members) {
      if (!Number.isInteger(m.userid) || m.userid <= 0 || seen.has(m.userid)) {
        continue
      }
      seen.add(m.userid)
      insMember.run(
        newId('mem'),
        existing.id,
        m.userid,
        m.userName.trim() || `用户#${m.userid}`,
        m.userAvatar ?? '',
        order++,
      )
    }
  })

  tx()
  return findScheduleByIdOrSlug(existing.id)
}

export function deleteSchedule(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM schedules WHERE id = ?').run(id)
  return res.changes > 0
}

export function listAssignments(params: {
  startDate: string
  endDate: string
  scheduleId?: string
}): Array<DutyAssignment> {
  const db = getDb()
  const sql = `
    SELECT
      a.*,
      s.name AS schedule_name,
      s.slug AS schedule_slug,
      s.color AS schedule_color,
      t.name AS shift_name,
      t.start_time AS start_time,
      t.end_time AS end_time
    FROM duty_assignments a
    JOIN schedules s ON s.id = a.schedule_id
    JOIN shift_templates t ON t.id = a.shift_id
    WHERE a.duty_date >= ? AND a.duty_date <= ?
    ${params.scheduleId ? 'AND a.schedule_id = ?' : ''}
    ORDER BY a.duty_date ASC, s.created_at ASC, t.sort_order ASC
  `
  const rows = (
    params.scheduleId
      ? db.prepare(sql).all(params.startDate, params.endDate, params.scheduleId)
      : db.prepare(sql).all(params.startDate, params.endDate)
  ) as Array<RawAssignmentRow>

  return rows.map(mapAssignment)
}

export function getAssignmentById(id: string): DutyAssignment | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT
        a.*,
        s.name AS schedule_name,
        s.slug AS schedule_slug,
        s.color AS schedule_color,
        t.name AS shift_name,
        t.start_time AS start_time,
        t.end_time AS end_time
      FROM duty_assignments a
      JOIN schedules s ON s.id = a.schedule_id
      JOIN shift_templates t ON t.id = a.shift_id
      WHERE a.id = ?`,
    )
    .get(id) as RawAssignmentRow | undefined
  return row ? mapAssignment(row) : null
}

export function upsertAssignment(input: {
  scheduleId: string
  shiftId: string
  dutyDate: string
  primaryUserId: number
  primaryName: string
  primaryAvatar?: string
  backupUserId?: number | null
  backupName?: string
  backupAvatar?: string
  note?: string
  source?: AssignmentSource
}): DutyAssignment {
  if (!isValidYmd(input.dutyDate)) {
    throw new Error('日期格式无效（应为 YYYY-MM-DD）')
  }
  const db = getDb()
  const now = new Date().toISOString()

  const existing = db
    .prepare(
      `SELECT id FROM duty_assignments
       WHERE schedule_id = ? AND shift_id = ? AND duty_date = ?`,
    )
    .get(input.scheduleId, input.shiftId, input.dutyDate) as
    | { id: string }
    | undefined

  const backupUid =
    input.backupUserId && input.backupUserId > 0 ? input.backupUserId : null
  const id = existing?.id ?? newId('asgn')

  if (existing) {
    db.prepare(
      `UPDATE duty_assignments SET
        primary_userid = ?, primary_name = ?, primary_avatar = ?,
        backup_userid = ?, backup_name = ?, backup_avatar = ?,
        note = ?, source = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.primaryUserId,
      input.primaryName.trim() || `用户#${input.primaryUserId}`,
      input.primaryAvatar ?? '',
      backupUid,
      backupUid ? (input.backupName ?? '').trim() || `用户#${backupUid}` : '',
      backupUid ? (input.backupAvatar ?? '') : '',
      (input.note ?? '').trim(),
      input.source ?? 'manual',
      now,
      id,
    )
  } else {
    db.prepare(
      `INSERT INTO duty_assignments (
        id, schedule_id, shift_id, duty_date,
        primary_userid, primary_name, primary_avatar,
        backup_userid, backup_name, backup_avatar,
        note, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.scheduleId,
      input.shiftId,
      input.dutyDate,
      input.primaryUserId,
      input.primaryName.trim() || `用户#${input.primaryUserId}`,
      input.primaryAvatar ?? '',
      backupUid,
      backupUid ? (input.backupName ?? '').trim() || `用户#${backupUid}` : '',
      backupUid ? (input.backupAvatar ?? '') : '',
      (input.note ?? '').trim(),
      input.source ?? 'manual',
      now,
      now,
    )
  }

  return getAssignmentById(id)!
}

export function deleteAssignment(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM duty_assignments WHERE id = ?').run(id)
  return res.changes > 0
}

export function previewOrApplyAutoRotation(params: {
  scheduleId: string
  startDate: string
  endDate: string
  startMemberIndex?: number
  mode?: 'fill_empty' | 'overwrite'
  preview?: boolean
}): {
  items: Array<AutoGeneratePreviewItem>
  created: number
  overwritten: number
  skipped: number
} {
  const schedule = findScheduleByIdOrSlug(params.scheduleId)
  if (!schedule) {
    throw new Error('排班组不存在')
  }
  if (!isValidYmd(params.startDate) || !isValidYmd(params.endDate)) {
    throw new Error('起止日期格式无效')
  }
  if (params.startDate > params.endDate) {
    throw new Error('开始日期不能晚于结束日期')
  }

  const existingList = listAssignments({
    startDate: params.startDate,
    endDate: params.endDate,
    scheduleId: schedule.id,
  })
  const existingMap = new Map<string, DutyAssignment>()
  for (const item of existingList) {
    existingMap.set(`${item.shiftId}:${item.dutyDate}`, item)
  }

  const items = generateRotationPreview({
    schedule,
    startDate: params.startDate,
    endDate: params.endDate,
    startMemberIndex: params.startMemberIndex ?? 0,
    mode: params.mode ?? 'fill_empty',
    existingMap,
  })

  let created = 0
  let overwritten = 0
  let skipped = 0
  for (const it of items) {
    if (it.action === 'create') created++
    else if (it.action === 'overwrite') overwritten++
    else skipped++
  }

  if (params.preview) {
    return { items, created, overwritten, skipped }
  }

  const db = getDb()
  const tx = db.transaction(() => {
    for (const it of items) {
      if (it.action === 'skip') continue
      upsertAssignment({
        scheduleId: it.scheduleId,
        shiftId: it.shiftId,
        dutyDate: it.dutyDate,
        primaryUserId: it.primaryUserId,
        primaryName: it.primaryName,
        primaryAvatar: it.primaryAvatar,
        backupUserId: it.backupUserId,
        backupName: it.backupName,
        backupAvatar: it.backupAvatar,
        source: 'auto',
      })
    }
  })
  tx()

  return { items, created, overwritten, skipped }
}

/** 查询当前时刻生效的值班人（跨插件生态开放接口核心） */
export function queryCurrentOncall(params?: {
  schedule?: string
  at?: Date
}): {
  timestamp: string
  items: Array<CurrentOncallEntry>
  notFound?: boolean
} {
  const now = params?.at ?? new Date()
  const today = todayYmd(now)
  const yesterday = addDaysYmd(today, -1)

  let targetSchedules: Array<ScheduleGroup>
  if (params?.schedule && params.schedule.trim()) {
    const found = findScheduleByIdOrSlug(params.schedule.trim())
    if (!found) {
      return { timestamp: now.toISOString(), items: [], notFound: true }
    }
    targetSchedules = [found]
  } else {
    targetSchedules = listSchedules(false)
  }

  const assignments = listAssignments({
    startDate: yesterday,
    endDate: today,
    scheduleId: targetSchedules.length === 1 ? targetSchedules[0].id : undefined,
  })

  const items = resolveCurrentOncall(targetSchedules, assignments, now)
  return { timestamp: now.toISOString(), items }
}

// ============================================================
// Swap / Cover Requests (atomic transaction on approve)
// ============================================================

interface RawSwapRow {
  id: string
  type: string
  schedule_id: string
  schedule_name: string
  source_assignment_id: string
  source_duty_date: string
  source_shift_name: string
  source_start_time: string
  source_end_time: string
  target_assignment_id: string | null
  target_duty_date: string | null
  target_shift_name: string | null
  requester_userid: number
  requester_name: string
  requester_avatar: string
  target_userid: number
  target_name: string
  target_avatar: string
  role: string
  reason: string
  status: string
  decision_note: string
  decided_by: number | null
  decided_at: string | null
  created_at: string
  updated_at: string
}

function mapSwap(r: RawSwapRow): SwapRequestRecord {
  return {
    id: r.id,
    type: r.type === 'swap' ? 'swap' : 'cover',
    scheduleId: r.schedule_id,
    scheduleName: r.schedule_name,
    sourceAssignmentId: r.source_assignment_id,
    sourceDutyDate: r.source_duty_date,
    sourceShiftName: r.source_shift_name,
    sourceStartTime: r.source_start_time,
    sourceEndTime: r.source_end_time,
    targetAssignmentId: r.target_assignment_id,
    targetDutyDate: r.target_duty_date,
    targetShiftName: r.target_shift_name,
    requesterUserId: r.requester_userid,
    requesterName: r.requester_name,
    requesterAvatar: r.requester_avatar,
    targetUserId: r.target_userid,
    targetName: r.target_name,
    targetAvatar: r.target_avatar,
    role: r.role === 'backup' ? 'backup' : 'primary',
    reason: r.reason,
    status: r.status as SwapRequestStatus,
    decisionNote: r.decision_note,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

const SWAP_SELECT_SQL = `
  SELECT
    sr.*,
    s.name AS schedule_name,
    sa.duty_date AS source_duty_date,
    st.name AS source_shift_name,
    st.start_time AS source_start_time,
    st.end_time AS source_end_time,
    ta.duty_date AS target_duty_date,
    tt.name AS target_shift_name
  FROM swap_requests sr
  JOIN schedules s ON s.id = sr.schedule_id
  JOIN duty_assignments sa ON sa.id = sr.source_assignment_id
  JOIN shift_templates st ON st.id = sa.shift_id
  LEFT JOIN duty_assignments ta ON ta.id = sr.target_assignment_id
  LEFT JOIN shift_templates tt ON tt.id = ta.shift_id
`

export function listSwapRequests(params?: {
  status?: string
  userid?: number
}): Array<SwapRequestRecord> {
  const db = getDb()
  const conds: Array<string> = []
  const args: Array<unknown> = []

  if (params?.status && params.status !== 'all') {
    conds.push('sr.status = ?')
    args.push(params.status)
  }
  if (params?.userid && params.userid > 0) {
    conds.push('(sr.requester_userid = ? OR sr.target_userid = ?)')
    args.push(params.userid, params.userid)
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
  const rows = db
    .prepare(`${SWAP_SELECT_SQL} ${where} ORDER BY sr.created_at DESC LIMIT 100`)
    .all(...args) as Array<RawSwapRow>
  return rows.map(mapSwap)
}

export function getSwapRequestById(id: string): SwapRequestRecord | null {
  const db = getDb()
  const row = db
    .prepare(`${SWAP_SELECT_SQL} WHERE sr.id = ?`)
    .get(id) as RawSwapRow | undefined
  return row ? mapSwap(row) : null
}

export function countPendingSwapsForUser(userid: number): number {
  if (!Number.isInteger(userid) || userid <= 0) return 0
  const db = getDb()
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM swap_requests
       WHERE target_userid = ? AND status = 'pending'`,
    )
    .get(userid) as { cnt: number }
  return Number(row?.cnt || 0)
}

export function createSwapRequest(input: {
  type: SwapRequestType
  sourceAssignmentId: string
  targetAssignmentId?: string | null
  requesterUserId: number
  requesterName: string
  requesterAvatar?: string
  targetUserId: number
  targetName: string
  targetAvatar?: string
  role?: SwapRole
  reason?: string
}): SwapRequestRecord {
  const source = getAssignmentById(input.sourceAssignmentId)
  if (!source) {
    throw new Error('源排班记录不存在')
  }
  const role: SwapRole = input.role === 'backup' ? 'backup' : 'primary'
  const slotOwner =
    role === 'backup' ? source.backupUserId : source.primaryUserId
  if (!slotOwner) {
    throw new Error('该班次未设置对应的主/备值班人')
  }
  if (input.targetUserId === input.requesterUserId) {
    throw new Error('不能向自己发起换班或代班申请')
  }

  let targetAssignId: string | null = null
  if (input.type === 'swap') {
    if (!input.targetAssignmentId) {
      throw new Error('互换班次必须选择对方的排班记录')
    }
    const targetAssign = getAssignmentById(input.targetAssignmentId)
    if (!targetAssign) {
      throw new Error('目标排班记录不存在')
    }
    if (targetAssign.id === source.id) {
      throw new Error('不能与同一条排班记录互换')
    }
    targetAssignId = targetAssign.id
  }

  const db = getDb()
  const now = new Date().toISOString()
  const id = newId('swap')

  db.prepare(
    `INSERT INTO swap_requests (
      id, type, schedule_id, source_assignment_id, target_assignment_id,
      requester_userid, requester_name, requester_avatar,
      target_userid, target_name, target_avatar,
      role, reason, status, decision_note, decided_by, decided_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', NULL, NULL, ?, ?)`,
  ).run(
    id,
    input.type,
    source.scheduleId,
    source.id,
    targetAssignId,
    input.requesterUserId,
    input.requesterName.trim() || `用户#${input.requesterUserId}`,
    input.requesterAvatar ?? '',
    input.targetUserId,
    input.targetName.trim() || `用户#${input.targetUserId}`,
    input.targetAvatar ?? '',
    role,
    (input.reason ?? '').trim(),
    now,
    now,
  )

  return getSwapRequestById(id)!
}

/**
 * 原子事务审批通过换班 / 代班申请：
 * - cover（代班）：将 source_assignment 对应角色更新为 target_user
 * - swap（互换）：将 source_assignment 与 target_assignment 对应角色原子互换
 * - 更新 swap_requests 状态为 approved
 */
export function approveSwapRequest(
  id: string,
  decidedBy: number,
  isAdmin: boolean,
): SwapRequestRecord {
  const db = getDb()
  const now = new Date().toISOString()

  const tx = db.transaction(() => {
    const req = getSwapRequestById(id)
    if (!req) {
      throw new Error('换班/代班申请不存在')
    }
    if (req.status !== 'pending') {
      throw new Error('该申请已处理，无法重复操作')
    }
    if (!isAdmin && req.targetUserId !== decidedBy) {
      throw new Error('仅目标值班同事或管理员可同意此申请')
    }

    const source = getAssignmentById(req.sourceAssignmentId)
    if (!source) {
      throw new Error('源排班记录已被删除')
    }

    if (req.type === 'cover') {
      if (req.role === 'backup') {
        db.prepare(
          `UPDATE duty_assignments
           SET backup_userid = ?, backup_name = ?, backup_avatar = ?, source = 'swap', updated_at = ?
           WHERE id = ?`,
        ).run(
          req.targetUserId,
          req.targetName,
          req.targetAvatar,
          now,
          source.id,
        )
      } else {
        db.prepare(
          `UPDATE duty_assignments
           SET primary_userid = ?, primary_name = ?, primary_avatar = ?, source = 'swap', updated_at = ?
           WHERE id = ?`,
        ).run(
          req.targetUserId,
          req.targetName,
          req.targetAvatar,
          now,
          source.id,
        )
      }
    } else {
      // swap: atomic exchange between source and target assignments
      if (!req.targetAssignmentId) {
        throw new Error('缺少互换的目标排班记录')
      }
      const target = getAssignmentById(req.targetAssignmentId)
      if (!target) {
        throw new Error('目标排班记录已被删除')
      }

      if (req.role === 'backup') {
        const sUid = source.backupUserId
        const sName = source.backupName
        const sAvatar = source.backupAvatar
        const tUid = target.backupUserId ?? req.targetUserId
        const tName = target.backupName || req.targetName
        const tAvatar = target.backupAvatar || req.targetAvatar

        db.prepare(
          `UPDATE duty_assignments
           SET backup_userid = ?, backup_name = ?, backup_avatar = ?, source = 'swap', updated_at = ?
           WHERE id = ?`,
        ).run(tUid, tName, tAvatar, now, source.id)

        db.prepare(
          `UPDATE duty_assignments
           SET backup_userid = ?, backup_name = ?, backup_avatar = ?, source = 'swap', updated_at = ?
           WHERE id = ?`,
        ).run(
          sUid ?? req.requesterUserId,
          sName || req.requesterName,
          sAvatar || req.requesterAvatar,
          now,
          target.id,
        )
      } else {
        const sUid = source.primaryUserId
        const sName = source.primaryName
        const sAvatar = source.primaryAvatar
        const tUid = target.primaryUserId
        const tName = target.primaryName
        const tAvatar = target.primaryAvatar

        db.prepare(
          `UPDATE duty_assignments
           SET primary_userid = ?, primary_name = ?, primary_avatar = ?, source = 'swap', updated_at = ?
           WHERE id = ?`,
        ).run(tUid, tName, tAvatar, now, source.id)

        db.prepare(
          `UPDATE duty_assignments
           SET primary_userid = ?, primary_name = ?, primary_avatar = ?, source = 'swap', updated_at = ?
           WHERE id = ?`,
        ).run(sUid, sName, sAvatar, now, target.id)
      }
    }

    db.prepare(
      `UPDATE swap_requests
       SET status = 'approved', decided_by = ?, decided_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(decidedBy, now, now, id)
  })

  tx()
  return getSwapRequestById(id)!
}

export function rejectSwapRequest(
  id: string,
  decidedBy: number,
  isAdmin: boolean,
  decisionNote = '',
): SwapRequestRecord {
  const db = getDb()
  const req = getSwapRequestById(id)
  if (!req) throw new Error('换班/代班申请不存在')
  if (req.status !== 'pending') throw new Error('该申请已处理')
  if (!isAdmin && req.targetUserId !== decidedBy) {
    throw new Error('仅目标值班同事或管理员可拒绝此申请')
  }

  const now = new Date().toISOString()
  db.prepare(
    `UPDATE swap_requests
     SET status = 'rejected', decision_note = ?, decided_by = ?, decided_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(decisionNote.trim(), decidedBy, now, now, id)

  return getSwapRequestById(id)!
}

export function cancelSwapRequest(
  id: string,
  actorUserId: number,
  isAdmin: boolean,
): SwapRequestRecord {
  const db = getDb()
  const req = getSwapRequestById(id)
  if (!req) throw new Error('换班/代班申请不存在')
  if (req.status !== 'pending') throw new Error('仅待处理申请可撤回')
  if (!isAdmin && req.requesterUserId !== actorUserId) {
    throw new Error('仅发起人或管理员可撤回此申请')
  }

  const now = new Date().toISOString()
  db.prepare(
    `UPDATE swap_requests SET status = 'cancelled', updated_at = ? WHERE id = ?`,
  ).run(now, id)

  return getSwapRequestById(id)!
}

// ============================================================
// Handover Logs
// ============================================================

interface RawHandoverRow {
  id: string
  schedule_id: string
  schedule_name: string
  schedule_color: string
  assignment_id: string | null
  duty_date: string
  shift_name: string
  author_userid: number
  author_name: string
  author_avatar: string
  status: string
  summary: string
  items_json: string
  created_at: string
  updated_at: string
}

function parseHandoverItems(raw: string): Array<HandoverItem> {
  try {
    const arr = JSON.parse(raw) as Array<Partial<HandoverItem>>
    if (!Array.isArray(arr)) return []
    return arr
      .filter((x) => x && typeof x.title === 'string' && x.title.trim())
      .map((x) => ({
        id: x.id || newId('hi'),
        title: String(x.title).trim(),
        detail: String(x.detail ?? '').trim(),
        done: Boolean(x.done),
        taskCreated: Boolean(x.taskCreated),
      }))
  } catch {
    return []
  }
}

function mapHandover(r: RawHandoverRow): HandoverRecord {
  return {
    id: r.id,
    scheduleId: r.schedule_id,
    scheduleName: r.schedule_name,
    scheduleColor: r.schedule_color,
    assignmentId: r.assignment_id,
    dutyDate: r.duty_date,
    shiftName: r.shift_name,
    authorUserId: r.author_userid,
    authorName: r.author_name,
    authorAvatar: r.author_avatar,
    status: (r.status as HandoverStatus) || 'normal',
    summary: r.summary,
    items: parseHandoverItems(r.items_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

export function listHandovers(scheduleId?: string): Array<HandoverRecord> {
  const db = getDb()
  const sql = `
    SELECT h.*, s.name AS schedule_name, s.color AS schedule_color
    FROM handovers h
    JOIN schedules s ON s.id = h.schedule_id
    ${scheduleId ? 'WHERE h.schedule_id = ?' : ''}
    ORDER BY h.duty_date DESC, h.created_at DESC
    LIMIT 100
  `
  const rows = (
    scheduleId ? db.prepare(sql).all(scheduleId) : db.prepare(sql).all()
  ) as Array<RawHandoverRow>
  return rows.map(mapHandover)
}

export function getHandoverById(id: string): HandoverRecord | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT h.*, s.name AS schedule_name, s.color AS schedule_color
       FROM handovers h
       JOIN schedules s ON s.id = h.schedule_id
       WHERE h.id = ?`,
    )
    .get(id) as RawHandoverRow | undefined
  return row ? mapHandover(row) : null
}

export function createHandover(input: {
  scheduleId: string
  assignmentId?: string | null
  dutyDate: string
  shiftName?: string
  authorUserId: number
  authorName: string
  authorAvatar?: string
  status: HandoverStatus
  summary: string
  items?: Array<{ id?: string; title: string; detail?: string; done?: boolean }>
}): HandoverRecord {
  if (!isValidYmd(input.dutyDate)) {
    throw new Error('日期格式无效')
  }
  const db = getDb()
  const now = new Date().toISOString()
  const id = newId('ho')

  const normalizedItems: Array<HandoverItem> = (input.items ?? [])
    .filter((x) => x.title.trim())
    .map((x) => ({
      id: x.id || newId('hi'),
      title: x.title.trim(),
      detail: (x.detail ?? '').trim(),
      done: Boolean(x.done),
      taskCreated: false,
    }))

  db.prepare(
    `INSERT INTO handovers (
      id, schedule_id, assignment_id, duty_date, shift_name,
      author_userid, author_name, author_avatar,
      status, summary, items_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.scheduleId,
    input.assignmentId ?? null,
    input.dutyDate,
    (input.shiftName ?? '').trim(),
    input.authorUserId,
    input.authorName.trim() || `用户#${input.authorUserId}`,
    input.authorAvatar ?? '',
    input.status,
    input.summary.trim(),
    JSON.stringify(normalizedItems),
    now,
    now,
  )

  return getHandoverById(id)!
}

export function updateHandover(
  id: string,
  input: {
    status?: HandoverStatus
    summary?: string
    items?: Array<HandoverItem>
  },
): HandoverRecord | null {
  const existing = getHandoverById(id)
  if (!existing) return null
  const db = getDb()
  const now = new Date().toISOString()

  const nextStatus = input.status ?? existing.status
  const nextSummary =
    input.summary !== undefined ? input.summary.trim() : existing.summary
  const nextItems =
    input.items !== undefined
      ? input.items
          .filter((x) => x.title.trim())
          .map((x) => ({
            id: x.id || newId('hi'),
            title: x.title.trim(),
            detail: (x.detail ?? '').trim(),
            done: Boolean(x.done),
            taskCreated: Boolean(x.taskCreated),
          }))
      : existing.items

  db.prepare(
    `UPDATE handovers SET status = ?, summary = ?, items_json = ?, updated_at = ? WHERE id = ?`,
  ).run(nextStatus, nextSummary, JSON.stringify(nextItems), now, id)

  return getHandoverById(id)
}

export function deleteHandover(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM handovers WHERE id = ?').run(id)
  return res.changes > 0
}
