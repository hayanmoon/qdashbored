import { expect, test } from '@playwright/test'
import { resetQueue } from './drive'

test('enqueue shows the row and a sample node runs it', async ({ page, request }) => {
  await resetQueue(request)
  await page.goto('/')
  await expect(page.getByText('No jobs yet')).toBeVisible()

  const res = await request.post('/api/queue', {
    data: { name: 'pull-request', labels: ['pr'] },
  })
  expect(res.ok()).toBeTruthy()
  const body = (await res.json()) as {
    queue: Array<{ queueId: string; name: string }>
  }
  const queueId = body.queue.find((item) => item.name === 'pull-request')?.queueId
  expect(queueId).toBeTruthy()

  const row = page.getByTestId(`queue-row-${queueId}`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('Running')
  await expect(row).toContainText('On node1')

  const state = (await (await request.get('/api/state')).json()) as {
    queue: Array<{ queueId: string; status: string; assignedNodeId?: string }>
  }
  const claimed = state.queue.find((item) => item.queueId === queueId)
  expect(claimed?.status).toBe('running')
  expect(claimed?.assignedNodeId).toBe('node1')
})
