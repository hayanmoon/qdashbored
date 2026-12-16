import { expect, test } from '@playwright/test'
import { enqueueJob, openRow, resetQueue } from './drive'

test('edit name dialog prefills the saved name', async ({ page, request }) => {
  await resetQueue(request)
  const queueId = await enqueueJob(request, 'hold-job', ['hold'])
  await openRow(page, queueId)

  await page.getByRole('button', { name: 'Edit queue' }).click()
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ada')
  await page.getByRole('button', { name: 'Start editing' }).click()
  await expect(page.getByText('Editing as Ada')).toBeVisible()
  await page.getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('button', { name: 'Edit queue' })).toBeEnabled()

  await page.getByRole('button', { name: 'Edit queue' }).click()
  const name = page.getByRole('textbox', { name: 'Your name' })
  await expect(name).toHaveValue('Ada')
  await name.fill('Grace')
  const entered = page.waitForRequest(
    (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/edit/enter',
  )
  await page.getByRole('button', { name: 'Start editing' }).click()
  expect((await entered).postDataJSON()).toEqual({ name: 'Grace' })
  await expect(page.getByText('Editing as Grace')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('queuedash.editorName')))
    .toBe('Grace')

  await page.getByRole('button', { name: 'Discard' }).click()
  await page.reload()
  await openRow(page, queueId)
  await page.getByRole('button', { name: 'Edit queue' }).click()
  await expect(page.getByRole('textbox', { name: 'Your name' })).toHaveValue('Grace')
})
