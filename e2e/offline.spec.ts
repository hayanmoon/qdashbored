import { expect, test } from '@playwright/test'
import { enqueueJob, offlineMessage, openRow, resetQueue } from './drive'
import { readRuntime, startClaimer, stopClaimer } from './runtime'

test('offline message clears when the claimer returns', async ({ page, request }) => {
  await resetQueue(request)
  const queueId = await enqueueJob(request, 'hold-job', ['hold'])
  await openRow(page, queueId)
  const message = offlineMessage(readRuntime().apiPort)

  await stopClaimer()
  try {
    await expect(page.getByText(message)).toBeVisible()
    await expect(page.getByTestId(`queue-row-${queueId}`)).toBeVisible()
  } finally {
    await startClaimer()
  }

  await expect(page.getByText(message)).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId(`queue-row-${queueId}`)).toBeVisible()
  await expect(page.getByText(message)).toHaveCount(0)
  const state = (await (await request.get('/api/state')).json()) as {
    queue: Array<{ queueId: string }>
  }
  expect(state.queue.map((item) => item.queueId)).toContain(queueId)
})
