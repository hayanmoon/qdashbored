import { useCallback, useEffect, useRef, useState } from 'react'
import {
  applyEdit as postApplyEdit,
  clearStopped as postClearStopped,
  discardEdit as postDiscardEdit,
  enterEdit as postEnterEdit,
  fetchState,
  forceEnterEdit as postForceEnterEdit,
  remove as postRemove,
  reorder as postReorder,
  stop as postStop,
} from '../lib/api'
import type {
  DevOpsMetrics,
  EditLock,
  JobQueue,
  QueueState,
} from '../types'

const POLL_MS = 1000
const TOKEN_KEY = 'queuedash.lockToken'
const NAME_KEY = 'queuedash.editorName'
const JOB_KEY = 'queuedash.selectedJob'

const EMPTY_METRICS: DevOpsMetrics = {
  history: [],
  totals: { enqueued: 0, triggered: 0 },
  current: {
    queued: 0,
    running: 0,
    nodesInUse: 0,
    nodesTotal: 0,
    executorsBusy: 0,
    executorsTotal: 0,
    needMoreNodes: false,
  },
  byJob: [],
}

export function useQueueDashboard() {
  const [state, setState] = useState<QueueState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lockToken, setLockToken] = useState<string | null>(() =>
    sessionStorage.getItem(TOKEN_KEY),
  )
  const [editorName, setEditorName] = useState<string>(
    () => sessionStorage.getItem(NAME_KEY) ?? '',
  )
  const [selectedJob, setSelectedJob] = useState<string>(
    () => sessionStorage.getItem(JOB_KEY) ?? '',
  )

  const lockTokenRef = useRef(lockToken)
  const editorNameRef = useRef(editorName)

  const persistSession = useCallback((token: string | null, name: string) => {
    lockTokenRef.current = token
    editorNameRef.current = name
    setLockToken(token)
    setEditorName(name)
    if (token) {sessionStorage.setItem(TOKEN_KEY, token)}
    else {sessionStorage.removeItem(TOKEN_KEY)}
    if (name) {sessionStorage.setItem(NAME_KEY, name)}
  }, [])

  const selectJob = useCallback((name: string) => {
    setSelectedJob(name)
    if (name) {sessionStorage.setItem(JOB_KEY, name)}
    else {sessionStorage.removeItem(JOB_KEY)}
  }, [])

  const refresh = useCallback(async () => {
    const token = lockTokenRef.current
    const name = editorNameRef.current
    try {
      const next = await fetchState()
      setState(next)
      setError((prev) => (prev === 'offline' ? null : prev))
      if (token && (!next.editLock || next.editLock.holderName !== name)) {
        persistSession(null, name)
      }
      setSelectedJob((prev) => {
        const names = next.jobs.map((j) => j.name)
        if (prev && names.includes(prev)) {return prev}
        const first = names[0] ?? ''
        if (first) {sessionStorage.setItem(JOB_KEY, first)}
        else {sessionStorage.removeItem(JOB_KEY)}
        return first
      })
    } catch {
      setError('offline')
    }
  }, [persistSession])

  useEffect(() => {
    const id = window.setInterval(() => {
      void refresh()
    }, POLL_MS)
    const kick = window.setTimeout(() => {
      void refresh()
    }, 0)
    return () => {
      window.clearInterval(id)
      window.clearTimeout(kick)
    }
  }, [refresh])

  const jobs: Array<JobQueue> = state?.jobs ?? []
  const current = jobs.find((j) => j.name === selectedJob) ?? null
  const editLock: EditLock | null = state?.editLock ?? null
  const isHolder =
    Boolean(lockToken) &&
    Boolean(editLock) &&
    editLock?.holderName === editorName &&
    Boolean(state?.editing)

  const enterEdit = useCallback(
    async (name: string) => {
      const result = await postEnterEdit(name)
      persistSession(result.lockToken, name.trim())
      setState(result)
      setError(null)
      return result
    },
    [persistSession],
  )

  const forceEnterEdit = useCallback(
    async (name: string) => {
      const result = await postForceEnterEdit(name)
      persistSession(result.lockToken, name.trim())
      setState(result)
      setError(null)
      return result
    },
    [persistSession],
  )

  const failAction = useCallback((err: unknown) => {
    setError(err instanceof Error ? err.message : 'Request failed')
  }, [])

  const applyEdit = useCallback(async () => {
    if (!lockToken) {
      setError('Missing edit lock token')
      return
    }
    try {
      const next = await postApplyEdit(lockToken)
      persistSession(null, editorName)
      setState(next)
      setError(null)
    } catch (error_) {
      failAction(error_)
    }
  }, [editorName, failAction, lockToken, persistSession])

  const discardEdit = useCallback(async () => {
    if (!lockToken) {
      setError('Missing edit lock token')
      return
    }
    try {
      const next = await postDiscardEdit(lockToken)
      persistSession(null, editorName)
      setState(next)
      setError(null)
    } catch (error_) {
      failAction(error_)
    }
  }, [editorName, failAction, lockToken, persistSession])

  const reorder = useCallback(
    async (jobName: string, orderedIds: Array<string>) => {
      if (!lockToken) {return}
      try {
        setState(await postReorder(jobName, orderedIds, lockToken))
        setError(null)
      } catch (error_) {
        failAction(error_)
      }
    },
    [failAction, lockToken],
  )

  const remove = useCallback(
    async (queueId: string) => {
      if (!lockToken) {return}
      try {
        setState(await postRemove(queueId, lockToken))
        setError(null)
      } catch (error_) {
        failAction(error_)
      }
    },
    [failAction, lockToken],
  )

  const stop = useCallback(
    async (queueId: string) => {
      try {
        setState(await postStop(queueId))
        setError(null)
      } catch (error_) {
        failAction(error_)
      }
    },
    [failAction],
  )

  const clearStopped = useCallback(async () => {
    try {
      setState(await postClearStopped())
      setError(null)
    } catch (error_) {
      failAction(error_)
    }
  }, [failAction])

  const nodeNames = Object.fromEntries(
    (state?.nodes ?? []).map((s) => [s.id, s.name]),
  ) as Record<string, string>

  return {
    jobs,
    current,
    selectedJob,
    selectJob,
    paused: state?.paused ?? false,
    editing: state?.editing ?? false,
    editLock,
    isHolder,
    editorName,
    runnerNote: state?.runnerNote ?? 'Waiting for the claimer.',
    error,
    nodeNames,
    nodes: state?.nodes ?? [],
    metrics: state?.metrics ?? EMPTY_METRICS,
    enterEdit,
    forceEnterEdit,
    applyEdit,
    discardEdit,
    reorder,
    stop,
    remove,
    clearStopped,
  }
}
