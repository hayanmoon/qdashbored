import { useState } from 'react'
import { DevOpsMetricsView } from './components/DevOpsMetricsView'
import { EditNameModal } from './components/EditNameModal'
import { QueueColumn } from './components/QueueColumn'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs'
import { useQueueDashboard } from './hooks/useQueueDashboard'
import { ApiConflictError, claimerTarget } from './lib/api'

export default function App() {
  const {
    jobs,
    current,
    selectedJob,
    selectJob,
    paused,
    editLock,
    isHolder,
    editorName,
    runnerNote,
    error,
    nodeNames,
    nodes,
    metrics,
    enterEdit,
    forceEnterEdit,
    applyEdit,
    discardEdit,
    reorder,
    stop,
    remove,
    clearStopped,
  } = useQueueDashboard()

  const [nameModalOpen, setNameModalOpen] = useState(false)
  const [lockMessage, setLockMessage] = useState<string | null>(null)

  const lockedByOther = Boolean(editLock) && !isHolder
  const offline = error === 'offline'

  async function handleStartEdit(name: string) {
    setNameModalOpen(false)
    try {
      await enterEdit(name)
      setLockMessage(null)
    } catch (error_) {
      if (error_ instanceof ApiConflictError) {
        setLockMessage(
          error_.editLock
            ? `${error_.editLock.holderName} is already modifying the list`
            : error_.message,
        )
        return
      }
      setLockMessage(error_ instanceof Error ? error_.message : 'Could not start edit')
    }
  }

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-[1440px] flex-col gap-6 px-6 py-8 md:px-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-muted-foreground">QueueDash</p>
          <h1 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">
            Run queue
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Pick a Jenkins job. Each name keeps its own ordered queue. Rows
            stay after the job is known, even when the list is empty.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={paused ? 'secondary' : 'outline'}>
            {paused ? 'Paused' : 'Live'}
          </Badge>

          {isHolder ? (
            <>
              <Badge variant="secondary">Editing as {editorName}</Badge>
              <Button type="button" onClick={() => void applyEdit()}>
                Apply
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void discardEdit()}
              >
                Discard
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={lockedByOther || offline || !current}
              onClick={() => {
                setLockMessage(null)
                setNameModalOpen(true)
              }}
            >
              Edit queue
            </Button>
          )}
        </div>
      </header>

      <Separator />

      {(lockedByOther || lockMessage) && (
        <Alert>
          <AlertTitle>Edit lock</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>
              {lockMessage ??
                (editLock
                  ? `${editLock.holderName} is already modifying the list`
                  : null)}
            </span>
            {lockedByOther ? (
              <Button
                type="button"
                variant="link"
                className="h-auto px-0"
                onClick={() => {
                  const name = window.prompt('Your name', 'Bob')
                  if (!name?.trim()) {return}
                  void forceEnterEdit(name.trim())
                    .then(() => setLockMessage(null))
                    .catch((error_: unknown) =>
                      setLockMessage(
                        error_ instanceof Error
                          ? error_.message
                          : 'Could not take the lock.',
                      ),
                    )
                }}
              >
                Take lock
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      )}

      <Alert variant={offline ? 'destructive' : 'default'}>
        <AlertDescription className="truncate">
          {offline
            ? `Can't reach the claimer at ${claimerTarget()}. Retrying.`
            : error
              ? error
              : runnerNote.length > 120
                ? `${runnerNote.slice(0, 117)}…`
                : runnerNote}
        </AlertDescription>
      </Alert>

      <Tabs defaultValue="queues" className="gap-4">
        <TabsList variant="line">
          <TabsTrigger value="queues">Queues</TabsTrigger>
          <TabsTrigger value="devops">Metrics</TabsTrigger>
        </TabsList>

        <TabsContent value="queues" className="flex flex-col gap-6">
          <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[minmax(16rem,22rem)_1fr]">
            <div className="flex flex-col gap-2">
              <label
                htmlFor="job-select"
                className="text-sm font-medium text-muted-foreground"
              >
                Jenkins job
              </label>
              <Select
                value={selectedJob}
                onValueChange={(value) => selectJob(value)}
              >
                <SelectTrigger id="job-select" className="w-full font-mono">
                  <SelectValue placeholder="Select a job" />
                </SelectTrigger>
                <SelectContent>
                  {jobs.map((job) => (
                    <SelectItem
                      key={job.name}
                      value={job.name}
                      className="font-mono"
                    >
                      {job.name}
                      {job.items.length === 0 ? ', empty' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {current ? (
              <div
                className="flex min-h-9 flex-wrap items-center gap-2"
                data-testid="job-labels"
              >
                <span className="text-sm text-muted-foreground">Labels</span>
                {current.labels.length === 0 ? (
                  <span className="text-sm text-muted-foreground">None</span>
                ) : (
                  current.labels.map((label) => (
                    <Badge key={label} variant="secondary" className="text-sm">
                      {label}
                    </Badge>
                  ))
                )}
              </div>
            ) : null}
          </div>

          {current ? (
            <QueueColumn
              jobName={current.name}
              labels={current.labels}
              items={current.items}
              nodes={nodes}
              nodeNames={nodeNames}
              editing={isHolder}
              onReorder={(ids) => void reorder(current.name, ids)}
              onStop={(id) => void stop(id)}
              onRemove={(id) => void remove(id)}
              onClearStopped={() => void clearStopped()}
            />
          ) : (
            <p className="text-muted-foreground">
              No jobs yet. POST /api/queue with {'{ name, labels[] }'}.
            </p>
          )}
        </TabsContent>

        <TabsContent value="devops">
          <DevOpsMetricsView metrics={metrics} />
        </TabsContent>
      </Tabs>

      <EditNameModal
        open={nameModalOpen}
        initialName={editorName}
        onCancel={() => setNameModalOpen(false)}
        onConfirm={(name) => void handleStartEdit(name)}
      />
    </div>
  )
}
