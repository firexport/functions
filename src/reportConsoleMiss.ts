import { FieldValue, type Firestore, getFirestore } from 'firebase-admin/firestore'
import { defineSecret } from 'firebase-functions/params'
import { logger } from 'firebase-functions/v2'
import { onRequest } from 'firebase-functions/v2/https'
import { decide, type Limits, type MissCounts, needsLimits, nextCounts, noticeText, type Outcome } from './decide'
import { notify } from './notify'
import { type MissReport, missId, parseReport } from './report'

// The extension sends one report here when something it relies on in the Firebase console has changed. The first and the
// third report of a (point, version) pair reach the maintainer's phone within seconds.
// What the extension sends and when: docs/console-change-alerts.md in the extension's repository.

const ntfyTopic = defineSecret('NTFY_TOPIC')

const COLLECTION = 'consoleMisses'
/** Reports from development builds, kept apart so that they do not mix with the real counts. */
const DEV_COLLECTION = 'consoleMisses_dev'
const LIMITS_PATH = 'consoleMissMeta/limits'

interface Recorded extends Outcome {
  collection: string
}

async function record(db: Firestore, report: MissReport, now: Date): Promise<Recorded> {
  const collection = report.dev ? DEV_COLLECTION : COLLECTION
  const ref = db.collection(collection).doc(missId(report))
  const limitsRef = db.doc(LIMITS_PATH)

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const stored = snap.data()
    const prev = stored as MissCounts | undefined
    let limits: Limits | undefined

    if (needsLimits(report, prev?.count)) {
      limits = (await tx.get(limitsRef)).data() as Limits | undefined
    }

    const outcome = decide(report, prev?.count, limits, now)

    if (!outcome.store) {
      return { ...outcome, collection }
    }

    const at = FieldValue.serverTimestamp()

    tx.set(ref, { ...nextCounts(prev, report), firstAt: stored?.firstAt ?? at, lastAt: at })

    if (outcome.limits) {
      tx.set(limitsRef, outcome.limits)
    }

    return { ...outcome, collection }
  })
}

/** Tapping the notification opens this document. */
function docLink(collection: string, id: string): string | undefined {
  const project = process.env.GCLOUD_PROJECT

  if (!project) return undefined

  return `https://console.firebase.google.com/project/${project}/firestore/databases/-default-/data/~2F${collection}~2F${encodeURIComponent(id)}`
}

export const reportConsoleMiss = onRequest(
  {
    region: 'asia-northeast3',
    cors: true,
    memory: '256MiB',
    timeoutSeconds: 30,
    // When the console changes, many installs report at once. The count may be approximate and only the first report has
    // to get through, so requests beyond this are dropped.
    maxInstances: 5,
    secrets: [ntfyTopic],
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).end()
      return
    }

    const parsed = parseReport(req.rawBody)

    if (!parsed.ok) {
      res.status(400).send(parsed.reason)
      return
    }

    const report = parsed.report
    let recorded: Recorded

    try {
      recorded = await record(getFirestore(), report, new Date())
    } catch (error) {
      logger.error('reportConsoleMiss: record failed', { point: report.point, version: report.version, error: String(error) })
      res.status(503).end()
      return
    }

    logger.info('reportConsoleMiss', {
      point: report.point,
      version: report.version,
      dev: report.dev,
      stored: recorded.store,
      count: recorded.count,
      notice: recorded.notice ?? null,
    })

    if (recorded.notice !== undefined) {
      const id = missId(report)

      try {
        await notify(
          ntfyTopic.value(),
          noticeText(recorded.notice, report, recorded.count),
          recorded.notice === 'cap' ? undefined : docLink(recorded.collection, id),
        )
      } catch (error) {
        logger.error('reportConsoleMiss: notify failed', { id, notice: recorded.notice, error: String(error) })
      }
    }

    res.status(204).end()
  },
)
