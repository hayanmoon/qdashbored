import { useMemo } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import type { QueueItem, NodeView } from '../types'
import {
  nextQueueId,
  runnableQueueIds,
  rowHint,
} from '../lib/queueVisibility'
import { QueueItemRow } from './QueueItemRow'

type Props = {
  jobName: string
  labels?: Array<string>
  items: Array<QueueItem>
  nodes: Array<NodeView>
  nodeNames: Record<string, string>
  editing: boolean
  onReorder: (orderedWaitingIds: Array<string>) => void
  onStop: (queueId: string) => void
  onRemove: (queueId: string) => void
  onClearStopped: () => void
}

export function QueueColumn({
  jobName,
  labels = [],
  items,
  nodes,
  nodeNames,
  editing,
  onReorder,
  onStop,
  onRemove,
  onClearStopped,
}: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const stoppedCount = items.filter((item) => item.status === 'stopped').length
  const waiting = useMemo(
    () => items.filter((item) => item.status !== 'running'),
    [items],
  )

  const runnable = useMemo(
    () => runnableQueueIds(waiting, nodes),
    [waiting, nodes],
  )

  const nextId = useMemo(
    () => nextQueueId(waiting, runnable),
    [waiting, runnable],
  )

  function handleDragEnd(event: DragEndEvent) {
    if (!editing) {return}
    const { active, over } = event
    if (!over || active.id === over.id) {return}

    const ids = waiting.map((item) => item.queueId)
    const oldIndex = ids.indexOf(String(active.id))
    const newIndex = ids.indexOf(String(over.id))
    if (oldIndex < 0 || newIndex < 0) {return}
    onReorder(arrayMove(ids, oldIndex, newIndex))
  }

  return (
    <Card
      className={cn(editing && 'ring-2 ring-primary/40')}
      aria-labelledby="job-queue-heading"
    >
      <CardHeader className="border-b">
        <CardDescription>Job queue</CardDescription>
        <CardTitle id="job-queue-heading" className="font-mono text-2xl">
          {jobName}
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-2">
          <span>Labels</span>
          {labels.length === 0 ? (
            <span>None</span>
          ) : (
            labels.map((label) => (
              <Badge key={label} variant="secondary">
                {label}
              </Badge>
            ))
          )}
        </CardDescription>
        <CardAction>
          <Badge variant="secondary">{items.length}</Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="pt-0">
        {items.length === 0 ? (
          <div className="space-y-1 py-8 text-muted-foreground">
            <p>Queue empty. The job stays in the dropdown.</p>
            <p className="text-sm">
              POST /api/queue with {'{ name, labels[] }'} to append rows.
            </p>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={items.map((item) => item.queueId)}
              strategy={verticalListSortingStrategy}
            >
              <ol className="flex list-none flex-col p-0">
                {items.map((item, index) => (
                  <li key={item.queueId}>
                    {index > 0 ? <Separator /> : null}
                    <QueueItemRow
                      item={item}
                      globalIndex={index + 1}
                      editing={editing}
                      hint={rowHint(item, nextId)}
                      nodeName={
                        item.assignedNodeId
                          ? (nodeNames[item.assignedNodeId] ??
                            item.assignedNodeId)
                          : null
                      }
                      onStop={onStop}
                      onRemove={onRemove}
                    />
                  </li>
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </CardContent>

      {stoppedCount > 0 ? (
        <CardFooter className="justify-end">
          <Button type="button" variant="outline" onClick={onClearStopped}>
            Clear {stoppedCount} stopped
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}
