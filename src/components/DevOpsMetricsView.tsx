import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type { DevOpsMetrics } from '../types'

type Props = {
  metrics: DevOpsMetrics
}

function SparkBars({
  values,
  max,
  label,
}: {
  values: Array<number>
  max: number
  label: string
}) {
  const ceiling = Math.max(max, 1)
  return (
    <div className="flex h-24 items-end gap-1" role="img" aria-label={label}>
      {values.map((v, i) => (
        <div
          key={`${label}-${i}`}
          className="flex-1 rounded-sm bg-primary/70"
          style={{ height: `${Math.max(8, (v / ceiling) * 100)}%` }}
          title={String(v)}
        />
      ))}
    </div>
  )
}

export function DevOpsMetricsView({ metrics }: Props) {
  const { current, totals, history, byJob } = metrics
  const queuedSeries = history.map((p) => p.queued)
  const triggeredSeries = history.map((p) => p.triggered)
  const busySeries = history.map((p) => p.executorsBusy)
  const maxQueued = Math.max(1, ...queuedSeries, current.queued)
  const maxTriggered = Math.max(1, ...triggeredSeries, totals.triggered)
  const maxBusy = Math.max(1, ...busySeries, current.executorsTotal)

  const util =
    current.executorsTotal === 0
      ? 0
      : Math.round((current.executorsBusy / current.executorsTotal) * 100)

  return (
    <div className="flex flex-col gap-6">
      {current.needMoreNodes ? (
        <Alert variant="destructive">
          <AlertTitle>More nodes needed</AlertTitle>
          <AlertDescription>
            Jobs are queued with no free matching executor.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert>
          <AlertTitle>Capacity</AlertTitle>
          <AlertDescription>
            {current.queued === 0
              ? 'No jobs are queued.'
              : 'A free executor matches the queued jobs.'}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Queued now" value={current.queued} />
        <StatCard label="Running now" value={current.running} />
        <StatCard
          label="Triggered total"
          value={totals.triggered}
          hint={`${totals.enqueued} enqueued`}
        />
        <StatCard
          label="Nodes in use"
          value={`${current.nodesInUse}/${current.nodesTotal}`}
          hint={`${current.executorsBusy}/${current.executorsTotal} · ${util}%`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>Over time</CardDescription>
            <CardTitle className="text-lg">Queued</CardTitle>
          </CardHeader>
          <CardContent>
            <SparkBars
              values={queuedSeries}
              max={maxQueued}
              label="Queued over time"
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Over time</CardDescription>
            <CardTitle className="text-lg">Triggered</CardTitle>
          </CardHeader>
          <CardContent>
            <SparkBars
              values={triggeredSeries}
              max={maxTriggered}
              label="Triggered over time"
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Over time</CardDescription>
            <CardTitle className="text-lg">Executors busy</CardTitle>
          </CardHeader>
          <CardContent>
            <SparkBars
              values={busySeries}
              max={maxBusy}
              label="Busy executors"
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardDescription>Per Jenkins job</CardDescription>
          <CardTitle className="text-lg">Counts</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {byJob.length === 0 ? (
            <p className="text-muted-foreground">No jobs yet.</p>
          ) : (
            byJob.map((row) => (
              <div
                key={row.name}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-0"
              >
                <p className="font-mono font-medium">{row.name}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">queued {row.queued}</Badge>
                  <Badge variant="outline">running {row.running}</Badge>
                  <Badge variant="outline">triggered {row.triggered}</Badge>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string
  value: string | number
  hint?: string
}) {
  return (
    <Card size="sm">
      <CardHeader className="gap-1">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="font-mono text-2xl tabular-nums">
          {value}
        </CardTitle>
        {hint ? (
          <CardDescription className="text-xs">{hint}</CardDescription>
        ) : null}
      </CardHeader>
    </Card>
  )
}
