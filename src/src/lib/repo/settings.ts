import { getDb } from '#/lib/db'
import type { ReminderConfig } from '#/lib/types'

const KEY_BOT = 'bot_config'
const KEY_REMINDER = 'reminder_config'
const KEY_ADMIN_IDS = 'known_admin_ids'
const KEY_SENT_LOG = 'reminder_sent_log'

export interface BotConfig {
  userid: number | null
  token: string
  name: string
}

function readJsonSetting<T>(key: string, fallback: T): T {
  const db = getDb()
  const row = db
    .prepare('SELECT value FROM sys_settings WHERE key = ?')
    .get(key) as { value: string } | undefined
  if (!row) return fallback
  try {
    return JSON.parse(row.value) as T
  } catch {
    return fallback
  }
}

function writeJsonSetting(key: string, value: unknown): void {
  const db = getDb()
  db.prepare(
    `INSERT INTO sys_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, JSON.stringify(value))
}

export function getBotConfig(): BotConfig {
  return readJsonSetting<BotConfig>(KEY_BOT, {
    userid: null,
    token: '',
    name: '值班助手',
  })
}

export function setBotConfig(cfg: BotConfig): void {
  writeJsonSetting(KEY_BOT, cfg)
}

export function getReminderConfig(): ReminderConfig {
  return readJsonSetting<ReminderConfig>(KEY_REMINDER, {
    enabled: false,
    mode: 'daily',
    dailyTime: '08:30',
    minutesBefore: 30,
    lastSentAt: null,
  })
}

export function setReminderConfig(cfg: ReminderConfig): ReminderConfig {
  const next: ReminderConfig = {
    enabled: Boolean(cfg.enabled),
    mode: cfg.mode === 'before_shift' ? 'before_shift' : 'daily',
    dailyTime: /^\d{2}:\d{2}$/.test(cfg.dailyTime) ? cfg.dailyTime : '08:30',
    minutesBefore: Math.max(5, Math.min(240, Math.round(cfg.minutesBefore || 30))),
    lastSentAt: cfg.lastSentAt ?? null,
  }
  writeJsonSetting(KEY_REMINDER, next)
  return next
}

export function getKnownAdminIds(): Array<number> {
  const list = readJsonSetting<Array<number>>(KEY_ADMIN_IDS, [])
  return Array.isArray(list)
    ? list.filter((n) => Number.isInteger(n) && n > 0)
    : []
}

export function recordKnownAdminId(userid: number): void {
  if (!Number.isInteger(userid) || userid <= 0) return
  const current = new Set(getKnownAdminIds())
  if (current.has(userid)) return
  current.add(userid)
  writeJsonSetting(KEY_ADMIN_IDS, Array.from(current))
}

export function hasReminderBeenSent(dedupKey: string): boolean {
  const map = readJsonSetting<Record<string, string>>(KEY_SENT_LOG, {})
  return Boolean(map[dedupKey])
}

export function markReminderSent(dedupKey: string, nowIso: string): void {
  const map = readJsonSetting<Record<string, string>>(KEY_SENT_LOG, {})
  // Keep only recent 300 entries to prevent unbounded growth
  const entries = Object.entries(map)
  const trimmed =
    entries.length > 300 ? Object.fromEntries(entries.slice(-250)) : map
  trimmed[dedupKey] = nowIso
  writeJsonSetting(KEY_SENT_LOG, trimmed)
}
