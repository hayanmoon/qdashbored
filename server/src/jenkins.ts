import type { Node } from './catalog.ts'
import { logger } from './logger.ts'

export type TriggerResult =
  | { ok: true; jobName: string; status: number; queueUrl?: string }
  | { ok: false; jobName: string; reason: string }

export type BuildWatch =
  | { phase: 'pending'; number?: number }
  | { phase: 'running'; number: number }
  | { phase: 'finished'; number?: number }

export function jenkinsConfigured(): boolean {
  return Boolean(process.env.JENKINS_URL?.trim())
}

function jenkinsBase(): string {
  return (process.env.JENKINS_URL?.trim() ?? '').replace(/\/$/, '')
}

export function jenkinsUrl(): string {
  return jenkinsBase()
}

export function jenkinsLogUrl(): string {
  const raw = jenkinsBase()
  if (!raw) {return 'unset'}
  return loggableUrl(raw)
}

function loggableUrl(raw: string): string {
  try {
    const url = new URL(raw)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return 'invalid'
  }
}

function jenkinsError(error: unknown): Error {
  const message = (error instanceof Error ? error.message : 'jenkins request failed')
    .replaceAll(/([a-z][a-z0-9+.-]*:\/\/)[^/\s]+@/gi, '$1')
  const err = new Error(message)
  err.name = error instanceof Error ? error.name : 'Error'
  return err
}

export function jenkinsJobPath(jobName: string): string {
  return jobName
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => `job/${encodeURIComponent(segment)}`)
    .join('/')
}

export async function fetchJenkinsNodes(): Promise<Array<Node> | null> {
  if (process.env.JENKINS_CAPACITY === '0') {return null}
  if (!jenkinsConfigured()) {return null}
  const root = jenkinsBase()
  const url =
    `${root}/computer/api/json` +
    '?tree=computer[displayName,assignedLabels[name],numExecutors,offline]'

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
    if (!res.ok) {
      logger.warn({ status: res.status }, 'jenkins nodes failed')
      return null
    }
    const data = (await res.json()) as {
      computer?: Array<{
        displayName?: string
        assignedLabels?: Array<{ name?: string }>
        numExecutors?: number
        offline?: boolean
      }>
    }

    const nodes: Array<Node> = []
    for (const node of data.computer ?? []) {
      const name = node.displayName ?? ''
      if (!name || name === 'Built-In Node' || name === 'master') {continue}
      if (node.offline) {continue}
      const labels = (node.assignedLabels ?? [])
        .map((l) => l.name)
        .filter((n): n is string => Boolean(n) && n !== name)
      if (labels.length === 0) {continue}

      nodes.push({
        id: `jenkins-${name}`,
        name,
        labels,
        executors: Math.max(1, node.numExecutors ?? 1),
      })
    }
    return nodes.length > 0 ? nodes : null
  } catch (error) {
    logger.error({ err: jenkinsError(error) }, 'jenkins nodes failed')
    return null
  }
}

export async function triggerJenkinsBuild(
  jobName: string,
  params?: Record<string, string>,
): Promise<TriggerResult> {
  const root = jenkinsBase()
  if (!root || process.env.JENKINS_TRIGGER === '0') {
    return { ok: false, jobName, reason: 'Jenkins trigger disabled' }
  }
  if (
    process.env.NODE_ENV === 'production' &&
    !process.env.QUEUE_API_TOKEN?.trim()
  ) {
    return { ok: false, jobName, reason: 'Jenkins trigger locked without API token' }
  }

  try {
    const jar = new Map<string, string>()

    const crumbRes = await fetch(`${root}/crumbIssuer/api/json`, {
      headers: { Accept: 'application/json' },
    })
    captureCookies(crumbRes, jar)

    if (!crumbRes.ok) {
      logger.warn({ jobName, status: crumbRes.status }, 'jenkins crumb failed')
      return { ok: false, jobName, reason: `crumb HTTP ${crumbRes.status}` }
    }

    const crumbBody = (await crumbRes.json()) as {
      crumb?: string
      crumbRequestField?: string
    }
    const field = crumbBody.crumbRequestField ?? 'Jenkins-Crumb'
    const crumb = crumbBody.crumb
    if (!crumb) {
      logger.warn({ jobName }, 'jenkins crumb missing')
      return { ok: false, jobName, reason: 'crumb missing in response' }
    }

    const headers = {
      [field]: crumb,
      Cookie: cookieHeader(jar),
    } satisfies Record<string, string>

    const trigger = await chooseTrigger(root, jobName, params)
    const buildRes = await postTrigger(trigger.url, headers, trigger.body)

    logger.info(
      { jobName, status: buildRes.status, url: loggableUrl(trigger.url) },
      'jenkins trigger',
    )
    if (accepted(buildRes.status)) {
      const location = buildRes.headers.get('location')?.trim()
      const queueUrl = await queueItemUrl(root, jobName, location)
      return {
        ok: true,
        jobName,
        status: buildRes.status,
        queueUrl,
      }
    }
    return { ok: false, jobName, reason: `build HTTP ${buildRes.status}` }
  } catch (error) {
    const err = jenkinsError(error)
    logger.error({ err, jobName }, 'jenkins trigger failed')
    return {
      ok: false,
      jobName,
      reason: error instanceof Error ? err.message : 'trigger failed',
    }
  }
}

/** Pending means Jenkins has not entered the build yet. */
export async function watchTriggeredBuild(
  jobName: string,
  queueUrl: string | undefined,
  buildNumber: number | undefined,
): Promise<BuildWatch> {
  const root = jenkinsBase()
  try {
    if (buildNumber) {return await readBuild(root, jobName, buildNumber)}
    if (!queueUrl) {return { phase: 'pending' }}
    const res = await fetch(queueApi(queueUrl), {
      signal: AbortSignal.timeout(2000),
    })
    if (res.status === 404) {
      return (await findBuildByQueue(root, jobName, queueUrl)) ?? { phase: 'pending' }
    }
    if (!res.ok) {
      logger.warn({ jobName, status: res.status }, 'jenkins watch failed')
      return { phase: 'pending' }
    }
    const data = (await res.json()) as {
      cancelled?: boolean
      executable?: { number?: number }
    }
    if (data.cancelled) {return { phase: 'finished' }}
    const number = data.executable?.number
    if (!number) {return { phase: 'pending' }}
    return await readBuild(root, jobName, number)
  } catch (error) {
    logger.error({ err: jenkinsError(error), jobName }, 'jenkins watch failed')
    return { phase: 'pending' }
  }
}

function accepted(status: number): boolean {
  return status === 201 || status === 302 || status === 303 || (status >= 200 && status < 300)
}

async function postTrigger(
  url: string,
  headers: Record<string, string>,
  body?: string,
): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers:
      body !== undefined
        ? { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }
        : headers,
    body,
    redirect: 'manual',
  })
}

async function chooseTrigger(
  root: string,
  jobName: string,
  params?: Record<string, string>,
): Promise<{ url: string; body?: string }> {
  const path = `${root}/${jenkinsJobPath(jobName)}`
  const keys = Object.entries(params ?? {}).filter(([, value]) => typeof value === 'string')
  if (keys.length > 0) {
    const query = keys
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join('&')
    return { url: `${path}/buildWithParameters?delay=0sec&${query}` }
  }
  if (await jobHasParameters(root, jobName)) {
    return { url: `${path}/buildWithParameters?delay=0sec`, body: '' }
  }
  return { url: `${path}/build?delay=0sec` }
}

async function jobHasParameters(root: string, jobName: string): Promise<boolean> {
  try {
    const res = await fetch(
      `${root}/${jenkinsJobPath(jobName)}/api/json?tree=property[parameterDefinitions[name]]`,
      { signal: AbortSignal.timeout(2000) },
    )
    if (!res.ok) {
      logger.warn({ jobName, status: res.status }, 'jenkins parameters failed')
      return false
    }
    const data = (await res.json()) as {
      property?: Array<{ parameterDefinitions?: Array<{ name?: string }> }>
    }
    return (data.property ?? []).some((prop) =>
      (prop.parameterDefinitions ?? []).some((def) => Boolean(def.name)),
    )
  } catch (error) {
    logger.error({ err: jenkinsError(error), jobName }, 'jenkins parameters failed')
    return false
  }
}

async function queueItemUrl(
  root: string,
  jobName: string,
  location: string | undefined,
): Promise<string | undefined> {
  if (location?.includes('/queue/item/')) {return location}
  try {
    const res = await fetch(
      `${root}/${jenkinsJobPath(jobName)}/api/json?tree=inQueue,queueItem[id]`,
      { signal: AbortSignal.timeout(2000) },
    )
    if (!res.ok) {
      logger.warn({ jobName, status: res.status }, 'jenkins queue lookup failed')
      return location
    }
    const data = (await res.json()) as { queueItem?: { id?: number } }
    if (data.queueItem?.id) {return `${root}/queue/item/${data.queueItem.id}/`}
  } catch (error) {
    // A failed lookup still returns the Location header, if Jenkins sent one.
    logger.warn({ err: jenkinsError(error), jobName }, 'jenkins queue lookup failed')
  }
  return location
}

function queueApi(queueUrl: string): string {
  const base = queueUrl.endsWith('/') ? queueUrl : `${queueUrl}/`
  return `${base}api/json?tree=cancelled,executable[number]`
}

async function readBuild(
  root: string,
  jobName: string,
  number: number,
): Promise<BuildWatch> {
  const res = await fetch(
    `${root}/${jenkinsJobPath(jobName)}/${number}/api/json?tree=building,result`,
    { signal: AbortSignal.timeout(2000) },
  )
  if (!res.ok) {
    logger.warn({ jobName, status: res.status, build: number }, 'jenkins build failed')
    return { phase: 'pending', number }
  }
  const data = (await res.json()) as { building?: boolean; result?: string | null }
  if (data.building) {return { phase: 'running', number }}
  if (data.result) {return { phase: 'finished', number }}
  return { phase: 'pending', number }
}

async function findBuildByQueue(
  root: string,
  jobName: string,
  queueUrl: string,
): Promise<BuildWatch | null> {
  const id = /\/queue\/item\/(\d+)/.exec(queueUrl)?.[1]
  if (!id) {return null}
  const res = await fetch(
    `${root}/${jenkinsJobPath(jobName)}/api/json?tree=builds[number,building,result,queueId]{0,10}`,
    { signal: AbortSignal.timeout(2000) },
  )
  if (!res.ok) {
    logger.warn({ jobName, status: res.status }, 'jenkins builds failed')
    return null
  }
  const data = (await res.json()) as {
    builds?: Array<{
      number: number
      building?: boolean
      result?: string | null
      queueId?: number
    }>
  }
  const hit = data.builds?.find((build) => String(build.queueId ?? '') === id)
  if (!hit) {return null}
  if (hit.building) {return { phase: 'running', number: hit.number }}
  if (hit.result) {return { phase: 'finished', number: hit.number }}
  return { phase: 'pending', number: hit.number }
}

function captureCookies(res: Response, jar: Map<string, string>) {
  const anyHeaders = res.headers as Headers & { getSetCookie?: () => Array<string> }
  const setCookies =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : (() => {
          const single = res.headers.get('set-cookie')
          return single ? [single] : []
        })()

  for (const raw of setCookies) {
    const pair = raw.split(';')[0]
    if (!pair) {continue}
    const eq = pair.indexOf('=')
    if (eq <= 0) {continue}
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}
