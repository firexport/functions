import type { NoticeText } from './decide'

// Phone notifications through ntfy. The topic name exists only as a secret of the function, because anyone who knows it can
// read the topic.
// The text goes as JSON to the root URL, not in headers, so that it may contain non-ASCII characters.

const NTFY_URL = 'https://ntfy.sh/'
const TIMEOUT_MS = 10 * 1000

export async function notify(topic: string, text: NoticeText, click?: string): Promise<void> {
  const body: { [key: string]: unknown } = {
    topic,
    title: text.title,
    message: text.message,
    priority: 4,
    tags: ['warning'],
  }

  if (click !== undefined) {
    body.click = click
  }

  const response = await fetch(NTFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })

  if (!response.ok) {
    throw new Error(`ntfy ${response.status}`)
  }
}
