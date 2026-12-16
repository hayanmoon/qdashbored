import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Props = {
  open: boolean
  initialName: string
  onCancel: () => void
  onConfirm: (name: string) => void
}

function NameField({
  initialName,
  onCancel,
  onConfirm,
}: {
  initialName: string
  onCancel: () => void
  onConfirm: (name: string) => void
}) {
  const [name, setName] = useState(initialName)

  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="editor-name">Your name</Label>
        <Input
          id="editor-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && name.trim()) {onConfirm(name.trim())}
          }}
          placeholder="Ada"
          autoComplete="nickname"
          autoFocus
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!name.trim()}
          onClick={() => onConfirm(name.trim())}
        >
          Start editing
        </Button>
      </DialogFooter>
    </>
  )
}

export function EditNameModal({
  open,
  initialName,
  onCancel,
  onConfirm,
}: Props) {
  const titleId = useId()

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {onCancel()}
      }}
    >
      <DialogContent
        className="sm:max-w-sm"
        aria-labelledby={titleId}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle id={titleId}>Who is editing?</DialogTitle>
          <DialogDescription>
            Others cannot reorder until you Apply or Discard.
          </DialogDescription>
        </DialogHeader>
        <NameField
          key={`${open}:${initialName}`}
          initialName={initialName}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  )
}
