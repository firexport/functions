import type { MissReport } from './report'

// What to record and what to notify about for one report. These are pure functions without Firestore, so the tests run them
// directly.

export const SELFTEST = 'selftest'
/** The report number at which a second notification, "spreading", is sent for a key. It separates a real change from one
 * person's unusual setup. */
export const SPREADING_AT = 3
/** The endpoint is public, so anyone can send a fake report. This many notifications go out per hour, then one that says
 * the limit was reached. */
export const HOURLY_NOTICE_CAP = 10
/** How many new keys a day can create. Beyond that, new keys are not recorded. */
export const DAILY_NEW_KEY_CAP = 50

export type NoticeKind = 'first' | 'spreading' | 'selftest'

/** consoleMissMeta/limits: the current hour and day (UTC) of the two limits. */
export interface Limits {
  hour: string
  noticesInHour: number
  capNoticeSent: boolean
  day: string
  newKeysInDay: number
}

/** consoleMisses/{point}@{version} without its times. */
export interface MissCounts {
  point: string
  version: string
  count: number
  langs: { [lang: string]: number }
  editions: { [edition: string]: number }
  browsers: { [browser: string]: number }
  lastShape?: string
}

export interface Outcome {
  /** false when the daily limit of new keys was reached and nothing is written. */
  store: boolean
  /** The count after this report is recorded. */
  count: number
  notice?: NoticeKind | 'cap'
  /** The changed limits, to be written if present. */
  limits?: Limits
}

/** Whether a notification is due at this count (the limits are not considered). */
export function dueNotice(report: MissReport, count: number): NoticeKind | undefined {
  if (report.point === SELFTEST) return 'selftest'
  if (report.dev) return undefined
  if (count === 1) return 'first'
  if (count === SPREADING_AT) return 'spreading'
  return undefined
}

/** Whether the limits have to be read. Only for a new key or when a notification is due, which keeps writes to that single
 * document low. */
export function needsLimits(report: MissReport, prevCount: number | undefined): boolean {
  return prevCount === undefined || dueNotice(report, (prevCount ?? 0) + 1) !== undefined
}

function hourOf(now: Date): string {
  return now.toISOString().slice(0, 13)
}

function dayOf(now: Date): string {
  return now.toISOString().slice(0, 10)
}

/** Resets the hour or the day when it has passed. */
export function rollLimits(limits: Limits | undefined, now: Date): Limits {
  const hour = hourOf(now)
  const day = dayOf(now)
  const sameHour = limits !== undefined && limits.hour === hour
  const sameDay = limits !== undefined && limits.day === day

  return {
    hour,
    noticesInHour: sameHour ? limits!.noticesInHour : 0,
    capNoticeSent: sameHour ? limits!.capNoticeSent : false,
    day,
    newKeysInDay: sameDay ? limits!.newKeysInDay : 0,
  }
}

/**
 * prevCount: the current count of the key (undefined if there is no document).
 * limits: the limits read when needsLimits is true (undefined if there is no document). Not needed when it is false.
 */
export function decide(report: MissReport, prevCount: number | undefined, limits: Limits | undefined, now: Date): Outcome {
  const count = (prevCount ?? 0) + 1

  if (!needsLimits(report, prevCount)) {
    return { store: true, count }
  }

  const next = rollLimits(limits, now)

  if (prevCount === undefined) {
    if (next.newKeysInDay >= DAILY_NEW_KEY_CAP) {
      return { store: false, count: 0 }
    }

    next.newKeysInDay += 1
  }

  const due = dueNotice(report, count)

  if (due === undefined) {
    return { store: true, count, limits: next }
  }

  if (next.noticesInHour < HOURLY_NOTICE_CAP) {
    next.noticesInHour += 1
    return { store: true, count, notice: due, limits: next }
  }

  if (!next.capNoticeSent) {
    next.capNoticeSent = true
    return { store: true, count, notice: 'cap', limits: next }
  }

  return { store: true, count, limits: next }
}

function bump(map: { [key: string]: number } | undefined, key: string | undefined): { [key: string]: number } {
  const out = { ...(map ?? {}) }

  if (key !== undefined) {
    out[key] = (out[key] ?? 0) + 1
  }

  return out
}

export function nextCounts(prev: MissCounts | undefined, report: MissReport): MissCounts {
  const next: MissCounts = {
    point: report.point,
    version: report.version,
    count: (prev ? prev.count : 0) + 1,
    langs: bump(prev && prev.langs, report.lang),
    editions: bump(prev && prev.editions, report.edition),
    browsers: bump(prev && prev.browsers, report.browser),
  }
  const lastShape = report.shape ?? (prev && prev.lastShape)

  if (lastShape !== undefined) {
    next.lastShape = lastShape
  }

  return next
}

const EDITION_LABEL: { [edition: string]: string } = { standard: 'Standard', enterprise: 'Enterprise' }

export interface NoticeText {
  title: string
  message: string
}

/** The text on the phone: only the point, version, language, database edition and count (nothing about the user). */
export function noticeText(kind: NoticeKind | 'cap', report: MissReport, count: number): NoticeText {
  if (kind === 'cap') {
    return {
      title: 'Firexport: notification limit reached',
      message: `${HOURLY_NOTICE_CAP} sent this hour · the rest is only recorded`,
    }
  }

  if (kind === 'selftest') {
    return {
      title: 'Firexport: test notification',
      message: [SELFTEST, report.version].concat(report.dev ? ['dev'] : []).join(' · '),
    }
  }

  const parts = [report.point, report.version]

  if (report.lang !== undefined) parts.push(report.lang)
  if (report.edition !== undefined) parts.push(EDITION_LABEL[report.edition])
  parts.push(`install #${count}`)

  return {
    title: kind === 'first' ? 'Firexport: console change detected' : 'Firexport: console change is spreading',
    message: parts.join(' · '),
  }
}
