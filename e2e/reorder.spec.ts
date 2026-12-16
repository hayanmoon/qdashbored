import { expect, test, type Page } from '@playwright/test'
import { enqueueJob, resetQueue, rowOrder } from './drive'
import { startClaimer, stopClaimer } from './runtime'

async function dragRow(page: Page, fromId: string, toId: string): Promise<void> {
  const from = page.getByTestId(`queue-row-${fromId}`).getByRole('button', {
    name: 'Drag to reorder hold-job',
  })
  const to = page.getByTestId(`queue-row-${toId}`).getByRole('button', {
    name: 'Drag to reorder hold-job',
  })
  const fromBox = await from.boundingBox()
  const toBox = await to.boundingBox()
  if (!fromBox || !toBox) {throw new Error('drag handle has no box')}
  const startX = fromBox.x + fromBox.width / 2
  const startY = fromBox.y + fromBox.height / 2
  const endX = toBox.x + toBox.width / 2
  const endY = toBox.y + toBox.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX, startY + 12)
  await page.mouse.move(endX, endY, { steps: 20 })
  await page.mouse.up()
}

test('reorder survives an apply and a claimer restart', async ({ page, request }) => {
  await resetQueue(request)
  const first = await enqueueJob(request, 'hold-job', ['hold'])
  const second = await enqueueJob(request, 'hold-job', ['hold'])
  const third = await enqueueJob(request, 'hold-job', ['hold'])
  await page.goto('/')
  await expect(page.getByTestId(`queue-row-${third}`)).toBeVisible()
  expect(await rowOrder(page)).toEqual([first, second, third])

  await page.getByRole('button', { name: 'Edit queue' }).click()
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ada')
  await page.getByRole('button', { name: 'Start editing' }).click()
  await expect(page.getByText('Editing as Ada')).toBeVisible()

  const reordered = page.waitForRequest(
    (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/reorder',
  )
  await dragRow(page, third, first)
  const reorderBody = (await reordered).postDataJSON() as { orderedIds: Array<string> }
  expect(reorderBody.orderedIds.slice(0, 3)).toEqual([third, first, second])
  await expect.poll(() => rowOrder(page)).toEqual([third, first, second])

  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('button', { name: 'Edit queue' })).toBeEnabled()

  await stopClaimer()
  await startClaimer()
  await page.reload()
  await expect.poll(() => rowOrder(page)).toEqual([third, first, second])
  const state = (await (await request.get('/api/state')).json()) as {
    queue: Array<{ queueId: string }>
  }
  expect(state.queue.map((item) => item.queueId)).toEqual([third, first, second])
})
