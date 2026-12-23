import { describe, expect, it } from 'vitest'
import {
  DAILY_NEW_KEY_CAP,
  decide,
  dueNotice,
  HOURLY_NOTICE_CAP,
  Limits,
  nextCounts,
  noticeText,
  rollLimits,
} from '../src/decide'
import { MAX_BODY_BYTES, MissReport, missId, parseReport } from '../src/report'

const NOW = new Date('2026-12-21T05:30:00Z')

function report(fields: Partial<MissReport> = {}): MissReport {
  return { point: 'pipeline_rows_unparsed', version: '2.0.7', dev: false, ...fields }
}

function parse(body: unknown) {
  return parseReport(JSON.stringify(body))
}

describe('parseReport', () => {
  it('accepts the known fields', () => {
    expect(parse({
      point: 'anchor_timeout:export_button',
      version: '2.0.7',
      browser: 'chrome 131',
      lang: 'ko',
      edition: 'enterprise',
      shape: 'rows,meta',
      dev: true,
    })).toEqual({
      ok: true,
      report: {
        point: 'anchor_timeout:export_button',
        version: '2.0.7',
        browser: 'chrome 131',
        lang: 'ko',
        edition: 'enterprise',
        shape: 'rows,meta',
        dev: true,
      },
    })

    expect(parse({ point: 'selftest', version: '2.0.7' })).toEqual({
      ok: true,
      report: { point: 'selftest', version: '2.0.7', dev: false },
    })

    // Four-part hotfix versions (such as 1.4.11.1) are accepted too.
    expect(parse({ point: 'selftest', version: '1.4.11.1' }).ok).toBe(true)
  })

  it('rejects the whole report when a field is unknown, so that a project ID or an email address is never stored', () => {
    expect(parse({ point: 'selftest', version: '2.0.7', projectId: 'p' })).toEqual({ ok: false, reason: 'unknown field projectId' })
    expect(parse({ point: 'selftest', version: '2.0.7', email: 'a@b.c' }).ok).toBe(false)
  })

  it('rejects values of the wrong shape', () => {
    expect(parse({ point: 'Pipeline', version: '2.0.7' }).ok).toBe(false)
    expect(parse({ point: 'ab', version: '2.0.7' }).ok).toBe(false)
    expect(parse({ point: 'a/b/c', version: '2.0.7' }).ok).toBe(false)
    expect(parse({ point: 'x'.repeat(65), version: '2.0.7' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7.1.1' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7', browser: 'Chrome 131' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7', lang: 'ko_KR' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7', edition: 'mongo' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7', shape: 'x'.repeat(201) }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7', shape: 'é' }).ok).toBe(false)
    expect(parse({ point: 'selftest', version: '2.0.7', dev: 'true' }).ok).toBe(false)
  })

  it('rejects anything that is not a JSON object', () => {
    expect(parseReport(undefined)).toEqual({ ok: false, reason: 'empty body' })
    expect(parseReport('')).toEqual({ ok: false, reason: 'empty body' })
    expect(parseReport('point=selftest')).toEqual({ ok: false, reason: 'not json' })
    expect(parseReport('[]')).toEqual({ ok: false, reason: 'not an object' })
    expect(parseReport('null')).toEqual({ ok: false, reason: 'not an object' })
  })

  it('does not read a body over 2 KB', () => {
    const big = JSON.stringify({ point: 'selftest', version: '2.0.7', pad: 'x'.repeat(MAX_BODY_BYTES) })
    expect(parseReport(Buffer.from(big))).toEqual({ ok: false, reason: 'body too large' })
  })

  it('uses point@version as the document ID', () => {
    expect(missId(report())).toBe('pipeline_rows_unparsed@2.0.7')
  })
})

describe('dueNotice', () => {
  it('is due only at the first and the third report', () => {
    expect([1, 2, 3, 4, 5].map((count) => dueNotice(report(), count))).toEqual([
      'first', undefined, 'spreading', undefined, undefined,
    ])
  })

  it('is never due for a development build', () => {
    expect(dueNotice(report({ dev: true }), 1)).toBeUndefined()
  })

  it('is always due for selftest, also from a development build', () => {
    expect(dueNotice(report({ point: 'selftest', dev: true }), 1)).toBe('selftest')
    expect(dueNotice(report({ point: 'selftest' }), 7)).toBe('selftest')
  })
})

describe('decide', () => {
  it('records a new key and sends a notification', () => {
    expect(decide(report(), undefined, undefined, NOW)).toEqual({
      store: true,
      count: 1,
      notice: 'first',
      limits: { hour: '2026-12-21T05', noticesInHour: 1, capNoticeSent: false, day: '2026-12-21', newKeysInDay: 1 },
    })
  })

  it('leaves the limits alone when the key is known and no notification is due', () => {
    expect(decide(report(), 1, undefined, NOW)).toEqual({ store: true, count: 2 })
  })

  it('says "spreading" at the third report', () => {
    const limits: Limits = { hour: '2026-12-21T05', noticesInHour: 1, capNoticeSent: false, day: '2026-12-21', newKeysInDay: 1 }
    expect(decide(report(), 2, limits, NOW)).toEqual({
      store: true,
      count: 3,
      notice: 'spreading',
      limits: { ...limits, noticesInHour: 2 },
    })
  })

  it('sends one limit notification over the hourly limit, then only records', () => {
    const full: Limits = { hour: '2026-12-21T05', noticesInHour: HOURLY_NOTICE_CAP, capNoticeSent: false, day: '2026-12-21', newKeysInDay: 3 }
    const first = decide(report(), undefined, full, NOW)

    expect(first.notice).toBe('cap')
    expect(first.store).toBe(true)
    expect(first.limits!.capNoticeSent).toBe(true)

    const second = decide(report({ point: 'runquery_unparsed' }), undefined, first.limits, NOW)

    expect(second.notice).toBeUndefined()
    expect(second.store).toBe(true)
  })

  it('resets the hourly count in the next hour', () => {
    const full: Limits = { hour: '2026-12-21T04', noticesInHour: HOURLY_NOTICE_CAP, capNoticeSent: true, day: '2026-12-21', newKeysInDay: 3 }
    expect(decide(report(), undefined, full, NOW)).toMatchObject({
      notice: 'first',
      limits: { hour: '2026-12-21T05', noticesInHour: 1, capNoticeSent: false, newKeysInDay: 4 },
    })
  })

  it('does not record new keys over the daily limit, but keeps counting known keys', () => {
    const full: Limits = { hour: '2026-12-21T05', noticesInHour: 0, capNoticeSent: false, day: '2026-12-21', newKeysInDay: DAILY_NEW_KEY_CAP }

    expect(decide(report(), undefined, full, NOW)).toEqual({ store: false, count: 0 })
    expect(decide(report(), 2, full, NOW)).toMatchObject({ store: true, count: 3, notice: 'spreading' })
    expect(rollLimits(full, new Date('2026-12-22T00:00:00Z')).newKeysInDay).toBe(0)
  })

  it('only records a new key of a development build, but counts it toward the daily limit', () => {
    expect(decide(report({ dev: true }), undefined, undefined, NOW)).toEqual({
      store: true,
      count: 1,
      limits: { hour: '2026-12-21T05', noticesInHour: 0, capNoticeSent: false, day: '2026-12-21', newKeysInDay: 1 },
    })
  })
})

describe('nextCounts', () => {
  it('counts by language, edition and browser, and keeps the last shape', () => {
    const first = nextCounts(undefined, report({ lang: 'ko', edition: 'enterprise', browser: 'chrome 131', shape: 'rows' }))

    expect(first).toEqual({
      point: 'pipeline_rows_unparsed',
      version: '2.0.7',
      count: 1,
      langs: { ko: 1 },
      editions: { enterprise: 1 },
      browsers: { 'chrome 131': 1 },
      lastShape: 'rows',
    })

    expect(nextCounts(first, report({ lang: 'en-US' }))).toEqual({
      ...first,
      count: 2,
      langs: { ko: 1, 'en-US': 1 },
    })
  })

  it('leaves out empty values, because Firestore rejects undefined', () => {
    const counts = nextCounts(undefined, report())

    expect(counts).toEqual({ point: 'pipeline_rows_unparsed', version: '2.0.7', count: 1, langs: {}, editions: {}, browsers: {} })
    expect('lastShape' in counts).toBe(false)
  })
})

describe('noticeText', () => {
  it('contains only the point, version, language, edition and count', () => {
    expect(noticeText('first', report({ lang: 'ko', edition: 'enterprise', browser: 'chrome 131', shape: 'rows' }), 1)).toEqual({
      title: 'Firexport: console change detected',
      message: 'pipeline_rows_unparsed · 2.0.7 · ko · Enterprise · install #1',
    })
    expect(noticeText('spreading', report(), 3)).toEqual({
      title: 'Firexport: console change is spreading',
      message: 'pipeline_rows_unparsed · 2.0.7 · install #3',
    })
  })

  it('has its own text for the test and the limit', () => {
    expect(noticeText('selftest', report({ point: 'selftest', dev: true }), 4)).toEqual({
      title: 'Firexport: test notification',
      message: 'selftest · 2.0.7 · dev',
    })
    expect(noticeText('cap', report(), 1).message).toBe(`${HOURLY_NOTICE_CAP} sent this hour · the rest is only recorded`)
  })
})
