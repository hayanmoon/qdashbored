import { expect, type APIRequestContext, type Page } from '@playwright/test'

export async function resetQueue(request: APIRequestContext): Promise<void> {
  const res = await request.post('/api/reset')
  expect(res.ok()).toBeTruthy()
}

export async function enqueueJob(
  request: APIRequestContext,
  name: string,
  labels: Array<string>,
): Promise<string> {
  const res = await request.post('/api/queue', {
    data: { name, labels },
  })
  expect(res.ok()).toBeTruthy()
  const body = (await res.json()) as {
    queue: Array<{ queueId: string; name: string }>
  }
  const row = [...body.queue].reverse().find((item) => item.name === name)
  if (!row) {throw new Error(`enqueue did not return ${name}`)}
  return row.queueId
}

export async function openRow(page: Page, queueId: string): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId(`queue-row-${queueId}`)).toBeVisible()
}

export async function rowOrder(page: Page): Promise<Array<string>> {
  return page.locator('[data-testid^="queue-row-"]').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-testid')?.replace('queue-row-', '') ?? ''),
  )
}

export function offlineMessage(apiPort: number): string {
  return `Can't reach the claimer at http://127.0.0.1:${apiPort}. Retrying.`
}
