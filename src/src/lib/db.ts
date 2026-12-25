import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { addDaysYmd, getWeekStart, isWeekendYmd, todayYmd } from '#/lib/dates'

const DB_SYMBOL = Symbol.for('oncall.db.singleton')

function resolveDbPath(): string {
  if (process.env.ONCALL_DB_PATH) {
    return process.env.ONCALL_DB_PATH
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'oncall.db')
  }
  return path.join(process.cwd(), 'data', 'oncall.db')
}

function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#84c56a',
      rotation_type TEXT NOT NULL DEFAULT 'weekly',
      has_backup INTEGER NOT NULL DEFAULT 1,
      skip_weekends INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shift_templates (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_shifts_schedule
      ON shift_templates(schedule_id, sort_order);

    CREATE TABLE IF NOT EXISTS rotation_members (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      userid INTEGER NOT NULL,
      user_name TEXT NOT NULL DEFAULT '',
      user_avatar TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      UNIQUE(schedule_id, userid)
    );

    CREATE INDEX IF NOT EXISTS idx_members_schedule
      ON rotation_members(schedule_id, sort_order);

    CREATE TABLE IF NOT EXISTS duty_assignments (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      shift_id TEXT NOT NULL REFERENCES shift_templates(id) ON DELETE CASCADE,
      duty_date TEXT NOT NULL,
      primary_userid INTEGER NOT NULL,
      primary_name TEXT NOT NULL DEFAULT '',
      primary_avatar TEXT NOT NULL DEFAULT '',
      backup_userid INTEGER,
      backup_name TEXT NOT NULL DEFAULT '',
      backup_avatar TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(schedule_id, shift_id, duty_date)
    );

    CREATE INDEX IF NOT EXISTS idx_assignments_date
      ON duty_assignments(duty_date, schedule_id);

    CREATE INDEX IF NOT EXISTS idx_assignments_schedule_date
      ON duty_assignments(schedule_id, duty_date);

    CREATE TABLE IF NOT EXISTS swap_requests (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      source_assignment_id TEXT NOT NULL REFERENCES duty_assignments(id) ON DELETE CASCADE,
      target_assignment_id TEXT REFERENCES duty_assignments(id) ON DELETE SET NULL,
      requester_userid INTEGER NOT NULL,
      requester_name TEXT NOT NULL DEFAULT '',
      requester_avatar TEXT NOT NULL DEFAULT '',
      target_userid INTEGER NOT NULL,
      target_name TEXT NOT NULL DEFAULT '',
      target_avatar TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'primary',
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      decision_note TEXT NOT NULL DEFAULT '',
      decided_by INTEGER,
      decided_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_swaps_target_status
      ON swap_requests(target_userid, status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_swaps_status_created
      ON swap_requests(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS handovers (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      assignment_id TEXT REFERENCES duty_assignments(id) ON DELETE SET NULL,
      duty_date TEXT NOT NULL,
      shift_name TEXT NOT NULL DEFAULT '',
      author_userid INTEGER NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      author_avatar TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'normal',
      summary TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_handovers_date
      ON handovers(duty_date DESC, created_at DESC);

    CREATE TABLE IF NOT EXISTS sys_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

/**
 * 首次启动幂等预置 2 个真实场景示例排班组：
 * 1. 「线上运维 On-Call（主/备 7×24 轮值）」（slug: ops-oncall）
 * 2. 「客服早晚班排班」（slug: cs-shifts）
 * 覆盖本周与下周排班记录、1 条示例待确认代班请求、2 条示例交接单（含待跟进遗留项）。
 */
function seedIfEmpty(db: Database.Database): void {
  if (process.env.ONCALL_SKIP_SEED === 'true') return
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM schedules')
    .get() as { cnt: number }
  if (row.cnt > 0) return

  const nowIso = new Date().toISOString()
  const today = todayYmd()
  const thisWeek = getWeekStart(today)
  const yesterday = addDaysYmd(today, -1)

  const users = [
    { id: 1, name: '演示管理员', avatar: '' },
    { id: 102, name: '林晨', avatar: '' },
    { id: 103, name: '周敏', avatar: '' },
    { id: 104, name: '陈宇', avatar: '' },
  ]

  const insertSchedule = db.prepare(`
    INSERT INTO schedules (
      id, slug, name, description, color, rotation_type,
      has_backup, skip_weekends, active, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
  `)

  const insertShift = db.prepare(`
    INSERT INTO shift_templates (id, schedule_id, name, start_time, end_time, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `)

  const insertMember = db.prepare(`
    INSERT INTO rotation_members (id, schedule_id, userid, user_name, user_avatar, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `)

  const insertAssign = db.prepare(`
    INSERT INTO duty_assignments (
      id, schedule_id, shift_id, duty_date,
      primary_userid, primary_name, primary_avatar,
      backup_userid, backup_name, backup_avatar,
      note, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?, ?)
  `)

  const insertSwap = db.prepare(`
    INSERT INTO swap_requests (
      id, type, schedule_id, source_assignment_id, target_assignment_id,
      requester_userid, requester_name, requester_avatar,
      target_userid, target_name, target_avatar,
      role, reason, status, decision_note, decided_by, decided_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', NULL, NULL, ?, ?)
  `)

  const insertHandover = db.prepare(`
    INSERT INTO handovers (
      id, schedule_id, assignment_id, duty_date, shift_name,
      author_userid, author_name, author_avatar,
      status, summary, items_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const tx = db.transaction(() => {
    // 1. 线上运维 On-Call（7x24 主备按周轮转）
    const s1 = 'sched_ops_oncall'
    const sh1 = 'shift_ops_24h'
    insertSchedule.run(
      s1,
      'ops-oncall',
      '线上运维 On-Call',
      '核心服务 7×24 主/备值守，负责线上告警响应与紧急故障处置',
      '#84c56a',
      'weekly',
      1,
      0,
      nowIso,
      nowIso,
    )
    insertShift.run(sh1, s1, '全天值守', '00:00', '24:00', 0)
    users.forEach((u, idx) => {
      insertMember.run(`mem_ops_${idx + 1}`, s1, u.id, u.name, u.avatar, idx)
    })

    // 2. 客服早晚班排班（工作日按天轮转，双班次）
    const s2 = 'sched_cs_shifts'
    const sh2a = 'shift_cs_day'
    const sh2b = 'shift_cs_eve'
    insertSchedule.run(
      s2,
      'cs-shifts',
      '客服早晚班排班',
      '客户支持早晚双班轮值，覆盖工作日 09:00-24:00 实时响应',
      '#2f7ae5',
      'daily',
      0,
      1,
      nowIso,
      nowIso,
    )
    insertShift.run(sh2a, s2, '早班', '09:00', '18:00', 0)
    insertShift.run(sh2b, s2, '晚班', '18:00', '24:00', 1)
    ;[users[1], users[2], users[3], users[0]].forEach((u, idx) => {
      insertMember.run(`mem_cs_${idx + 1}`, s2, u.id, u.name, u.avatar, idx)
    })

    // 覆盖本周 + 下周（共 14 天）
    let seq = 1
    let sampleSwapSourceId: string | null = null
    let todayOpsAssignId: string | null = null

    for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
      const date = addDaysYmd(thisWeek, dayOffset)
      const weekIdx = Math.floor(dayOffset / 7)
      // Ops On-Call: week 0 -> user[1] primary, user[0] backup; week 1 -> user[2] primary, user[3] backup
      const opsPrimary = users[(weekIdx + 1) % users.length]
      const opsBackup = users[(weekIdx + 2) % users.length]
      const opsId = `asgn_seed_${seq++}`
      insertAssign.run(
        opsId,
        s1,
        sh1,
        date,
        opsPrimary.id,
        opsPrimary.name,
        opsPrimary.avatar,
        opsBackup.id,
        opsBackup.name,
        opsBackup.avatar,
        dayOffset === 0 ? '本周发布窗口期，请关注数据库慢查询告警' : '',
        nowIso,
        nowIso,
      )
      if (date === today) {
        todayOpsAssignId = opsId
      }
      // Pick a future day in week 0 or week 1 where opsPrimary != user[0] so user[0] gets a pending swap request
      if (
        !sampleSwapSourceId &&
        date >= today &&
        opsPrimary.id !== users[0].id
      ) {
        sampleSwapSourceId = opsId
      }

      // CS Shifts: skip weekends
      if (!isWeekendYmd(date)) {
        const csMembers = [users[1], users[2], users[3], users[0]]
        const dayMember = csMembers[(dayOffset * 2) % csMembers.length]
        const eveMember = csMembers[(dayOffset * 2 + 1) % csMembers.length]
        insertAssign.run(
          `asgn_seed_${seq++}`,
          s2,
          sh2a,
          date,
          dayMember.id,
          dayMember.name,
          dayMember.avatar,
          null,
          '',
          '',
          '',
          nowIso,
          nowIso,
        )
        insertAssign.run(
          `asgn_seed_${seq++}`,
          s2,
          sh2b,
          date,
          eveMember.id,
          eveMember.name,
          eveMember.avatar,
          null,
          '',
          '',
          '',
          nowIso,
          nowIso,
        )
      }
    }

    // 示例待确认代班请求（发给演示管理员，方便开箱体验审批流与角标）
    if (sampleSwapSourceId) {
      insertSwap.run(
        'swap_seed_1',
        'cover',
        s1,
        sampleSwapSourceId,
        null,
        users[1].id,
        users[1].name,
        users[1].avatar,
        users[0].id,
        users[0].name,
        users[0].avatar,
        'primary',
        '当日下午需参加客户现场保障会议，麻烦协助代班一天，感谢！',
        nowIso,
        nowIso,
      )
    }

    // 示例值班交接单 1（有待跟进遗留项，可一键转 DooTask 任务）
    insertHandover.run(
      'ho_seed_1',
      s1,
      todayOpsAssignId,
      today,
      '全天值守',
      users[1].id,
      users[1].name,
      users[1].avatar,
      'followup',
      '今日凌晨 02:15 触发 Redis 内存水位 82% 告警，已临时清理过期缓存键降至 61%，需后续排查大 Key 来源并调整淘汰策略。',
      JSON.stringify([
        {
          id: 'hi_1',
          title: '排查 Redis 订单缓存大 Key 并优化 TTL',
          detail: '重点检查 order:session:* 前缀，确认是否存在未设置过期时间的写入路径。',
          done: false,
          taskCreated: false,
        },
        {
          id: 'hi_2',
          title: '核对备份集群定时快照校验日志',
          detail: '确认今晨 04:00 异地快照校验通过。',
          done: true,
          taskCreated: false,
        },
      ]),
      nowIso,
      nowIso,
    )

    // 示例值班交接单 2（正常）
    insertHandover.run(
      'ho_seed_2',
      s2,
      null,
      yesterday,
      '晚班',
      users[2].id,
      users[2].name,
      users[2].avatar,
      'normal',
      '晚班共处理 18 条客户工单，均在 SLA 时限内闭环，无未解决紧急故障。',
      JSON.stringify([]),
      nowIso,
      nowIso,
    )
  })

  tx()
}

export function getDb(): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    return g[DB_SYMBOL]!
  }

  const dbPath = resolveDbPath()
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }

  const db = new Database(dbPath)
  initSchema(db)
  seedIfEmpty(db)

  g[DB_SYMBOL] = db
  return db
}

/** 仅用于单元测试重置内存库 */
export function resetDbForTesting(
  customDb?: Database.Database,
): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    try {
      g[DB_SYMBOL]!.close()
    } catch {
      // ignore
    }
  }
  const db = customDb ?? new Database(':memory:')
  initSchema(db)
  g[DB_SYMBOL] = db
  return db
}
