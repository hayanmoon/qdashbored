import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { QueueItem } from '../types'
import type { RowHint } from '../lib/queueVisibility'

type Props = {
  item: QueueItem
  globalIndex: number
  editing: boolean
  hint: RowHint | null
  nodeName?: string | null
  onStop: (queueId: string) => void
  onRemove: (queueId: string) => void
}

export function QueueItemRow({
  item,
  globalIndex,
  editing,
  hint,
  nodeName,
  onStop,
  onRemove,
}: Props) {
  const isRunning = item.status === 'running'
  const isStarting = item.status === 'starting'
  const canDrag = editing && !isRunning && !isStarting
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.queueId, disabled: !canDrag })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  const state =
    item.status === 'stopped'
      ? 'Stopped'
      : isRunning
        ? 'Running'
        : isStarting
          ? 'Starting'
          : hint === 'next'
            ? 'Next'
            : hint === 'waiting'
              ? 'Waiting'
              : null

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`queue-row-${item.queueId}`}
      className={cn(
        'flex items-center gap-3 py-3',
        (isDragging || hint === 'next') && 'bg-accent/60',
        isRunning && 'bg-muted/40',
      )}
    >
      <span
        className="w-6 shrink-0 text-right font-mono text-xs text-muted-foreground"
        aria-hidden="true"
      >
        {globalIndex}
      </span>

      {canDrag ? (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className="shrink-0 cursor-grab active:cursor-grabbing"
          aria-label={`Drag to reorder ${item.name}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden="true" />
        </Button>
      ) : (
        <span className="size-7 shrink-0" aria-hidden="true" />
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate font-mono text-sm font-medium">
            {item.name}
          </span>
          {state === 'Next' ? <Badge>Next</Badge> : null}
          {state === 'Waiting' ? (
            <Badge variant="secondary">Waiting</Badge>
          ) : null}
          {state === 'Starting' ? <Badge variant="secondary">Starting</Badge> : null}
          {state === 'Running' ? <Badge variant="outline">Running</Badge> : null}
          {state === 'Stopped' ? (
            <Badge variant="destructive">Stopped</Badge>
          ) : null}
        </div>
        {isRunning && nodeName ? (
          <p className="text-xs text-muted-foreground">On {nodeName}</p>
        ) : null}
        {isStarting && nodeName ? (
          <p className="text-xs text-muted-foreground">
            Waiting for Jenkins on {nodeName}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
        {item.status === 'queued' || isRunning || isStarting ? (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => onStop(item.queueId)}
            aria-label={`Stop ${item.name}`}
          >
            Stop
          </Button>
        ) : null}
        {editing && !isRunning && !isStarting ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onRemove(item.queueId)}
            aria-label={`Remove ${item.name}`}
          >
            Remove
          </Button>
        ) : null}
      </div>
    </div>
  )
}
