// One "the console seems to have changed" report from the extension. The accepted shape is narrow, so that personal data or
// project details are not stored even if a report carried them.

export type Edition = 'standard' | 'enterprise'

export interface MissReport {
  /** Where it was noticed, for example pipeline_rows_unparsed or anchor_timeout:export_button. */
  point: string
  /** Extension version, x.y.z or x.y.z.w (hotfixes such as 1.4.11.1). */
  version: string
  /** Browser and major version, for example 'chrome 131'. */
  browser?: string
  /** Console language (<html lang>). */
  lang?: string
  edition?: Edition
  /** Only the names of the top-level keys of the response that could not be read. */
  shape?: string
  /** A development build. It is recorded without a notification (selftest does send one). */
  dev: boolean
}

export const MAX_BODY_BYTES = 2048

const POINT = /^[a-z0-9_:.-]{3,64}$/
const VERSION = /^\d{1,4}(\.\d{1,4}){2,3}$/
const BROWSER = /^[a-z]{2,16} \d{1,4}$/
const LANG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/
const SHAPE = /^[\x20-\x7e]{1,200}$/
const EDITIONS: Edition[] = ['standard', 'enterprise']
const KEYS = ['point', 'version', 'browser', 'lang', 'edition', 'shape', 'dev']

export type Parsed = { ok: true; report: MissReport } | { ok: false; reason: string }

function isText(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value)
}

export function parseReport(raw: Buffer | string | undefined): Parsed {
  if (raw === undefined || raw.length === 0) {
    return { ok: false, reason: 'empty body' }
  }

  if (raw.length > MAX_BODY_BYTES) {
    return { ok: false, reason: 'body too large' }
  }

  let body: unknown

  try {
    body = JSON.parse(raw.toString())
  } catch {
    return { ok: false, reason: 'not json' }
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, reason: 'not an object' }
  }

  const fields = body as { [key: string]: unknown }
  const unknownKey = Object.keys(fields).find((key) => KEYS.indexOf(key) === -1)

  if (unknownKey !== undefined) {
    return { ok: false, reason: `unknown field ${unknownKey.slice(0, 32)}` }
  }

  if (!isText(fields.point, POINT)) {
    return { ok: false, reason: 'bad point' }
  }

  if (!isText(fields.version, VERSION)) {
    return { ok: false, reason: 'bad version' }
  }

  if (fields.browser !== undefined && !isText(fields.browser, BROWSER)) {
    return { ok: false, reason: 'bad browser' }
  }

  if (fields.lang !== undefined && !isText(fields.lang, LANG)) {
    return { ok: false, reason: 'bad lang' }
  }

  if (fields.edition !== undefined && EDITIONS.indexOf(fields.edition as Edition) === -1) {
    return { ok: false, reason: 'bad edition' }
  }

  if (fields.shape !== undefined && !isText(fields.shape, SHAPE)) {
    return { ok: false, reason: 'bad shape' }
  }

  if (fields.dev !== undefined && typeof fields.dev !== 'boolean') {
    return { ok: false, reason: 'bad dev' }
  }

  const report: MissReport = { point: fields.point, version: fields.version, dev: fields.dev === true }

  if (fields.browser !== undefined) report.browser = fields.browser
  if (fields.lang !== undefined) report.lang = fields.lang
  if (fields.edition !== undefined) report.edition = fields.edition as Edition
  if (fields.shape !== undefined) report.shape = fields.shape

  return { ok: true, report }
}

/** Firestore document ID. `point` cannot contain '/', so it is used as it is. */
export function missId(report: Pick<MissReport, 'point' | 'version'>): string {
  return `${report.point}@${report.version}`
}
