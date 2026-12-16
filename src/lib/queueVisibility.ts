import { nodeHasAllLabels, type NodeView, type QueueItem } from '../types'

export type RowHint = 'next' | 'waiting'

export function runnableQueueIds(
  waiting: Array<QueueItem>,
  nodes: Array<NodeView>,
): Set<string> {
  const reserved = new Map<string, number>()
  const runnable = new Set<string>()

  for (const item of waiting) {
    if (item.status !== 'queued') {continue}
    const node = pickFree(nodes, item.labels, reserved)
    if (!node) {continue}
    runnable.add(item.queueId)
    reserved.set(node.id, (reserved.get(node.id) ?? 0) + 1)
  }
  return runnable
}

function pickFree(
  nodes: Array<NodeView>,
  required: Array<string>,
  reserved: Map<string, number>,
): NodeView | null {
  for (const node of nodes) {
    if (!nodeHasAllLabels(node.labels, required)) {continue}
    const used = reserved.get(node.id) ?? 0
    if (node.free - used > 0) {return node}
  }
  return null
}

export function nextQueueId(
  waiting: Array<QueueItem>,
  runnable: Set<string>,
): string | null {
  for (const item of waiting) {
    if (item.status !== 'queued') {continue}
    if (runnable.has(item.queueId)) {return item.queueId}
  }
  return null
}

export function rowHint(
  item: QueueItem,
  nextId: string | null,
): RowHint | null {
  if (item.status !== 'queued') {return null}
  if (nextId && item.queueId === nextId) {return 'next'}
  return 'waiting'
}
