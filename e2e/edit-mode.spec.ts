import { expect, test } from '@playwright/test'
import { enqueueJob, openRow, resetQueue } from './drive'

test('edit mode keeps polling and apply sends the lock token', async ({
  page,
  request,
}) => {
  await resetQueue(request)
  const queueId = await enqueueJob(request, 'hold-job', ['hold'])
  await openRow(page, queueId)

  await page.getByRole('button', { name: 'Edit queue' }).click()
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ada')
  await page.getByRole('button', { name: 'Start editing' }).click()
  await expect(page.getByText('Editing as Ada')).toBeVisible()
  await page.waitForTimeout(400)

  const hits: Array<number> = []
  const onRequest = (req: { method: () => string; url: () => string }) => {
    const url = new URL(req.url())
    if (req.method() === 'GET' && url.pathname === '/api/state') {hits.push(Date.now())}
  }
  page.on('request', onRequest)
  await page.waitForTimeout(3000)
  page.off('request', onRequest)

  const gaps = hits.slice(1).map((at, index) => at - hits[index]!)
  expect(hits.length, `polls ${hits.join(',')}`).toBeGreaterThanOrEqual(2)
  expect(hits.length, `polls ${hits.join(',')}`).toBeLessThanOrEqual(4)
  for (const gap of gaps) {
    expect(gap, `gaps ${gaps.join(',')}`).toBeGreaterThan(600)
    expect(gap, `gaps ${gaps.join(',')}`).toBeLessThan(1600)
  }

  const token = await page.evaluate(() => sessionStorage.getItem('queuedash.lockToken'))
  expect(token).toBeTruthy()
  const apply = page.waitForRequest(
    (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/edit/apply',
  )
  await page.getByRole('button', { name: 'Apply' }).click()
  expect((await apply).postDataJSON()).toEqual({ token })

  await expect(page.getByRole('button', { name: 'Edit queue' })).toBeEnabled()
  const state = (await (await request.get('/api/state')).json()) as {
    editing: boolean
    paused: boolean
    editLock: unknown
  }
  expect(state.editing).toBe(false)
  expect(state.paused).toBe(false)
  expect(state.editLock).toBeNull()
})
