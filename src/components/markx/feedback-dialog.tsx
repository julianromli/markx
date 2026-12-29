import { useState } from "react"
import { Radio } from "@base-ui/react/radio"
import { useRouter } from "@tanstack/react-router"
import { toast } from "sonner"

import { ScreenshotField } from "@/components/markx/screenshot-field"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import {
  FEEDBACK_TYPES,
  MAX_FEEDBACK_LENGTH,
  feedbackToFormData,
} from "@/lib/markx/feedback"
import type { FeedbackType } from "@/lib/markx/feedback"
import { sendFeedback } from "@/lib/server/feedback"

const TYPES: Record<FeedbackType, { label: string; placeholder: string }> = {
  bug: {
    label: "Bug",
    placeholder: "What happened, and what did you expect?",
  },
  idea: { label: "Idea", placeholder: "What would make markx better?" },
  question: { label: "Question", placeholder: "What would you like to know?" },
}

/** Feedback form for signed-in users. */
export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [type, setType] = useState<FeedbackType>("bug")
  // Kept when the dialog closes, so closing by accident loses nothing.
  const [message, setMessage] = useState("")
  const [screenshot, setScreenshot] = useState<File | null>(null)
  const [sending, setSending] = useState(false)

  async function submit() {
    const text = message.trim()
    if (!text || sending) return
    setSending(true)
    try {
      const page = router.state.matches.at(-1)?.routeId
      // A refused call (401, 429) arrives as a plain Response, not an error.
      const result: { ok: boolean } = await sendFeedback({
        data: feedbackToFormData({
          type,
          message: text,
          page,
          screenshot: screenshot ?? undefined,
        }),
      })
      if (!result.ok) throw new Error("Feedback was not saved")
      setMessage("")
      setScreenshot(null)
      onOpenChange(false)
      toast.success("Thanks! Your feedback was sent.")
    } catch {
      toast.error("Could not send your feedback. Please try again later.")
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send feedback</DialogTitle>
          <DialogDescription>
            We may reply to your account email.
          </DialogDescription>
        </DialogHeader>
        <form
          // min-w-0: a long file name must not widen the dialog's grid.
          className="min-w-0 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <RadioGroup
            aria-label="Type"
            className="grid-cols-3 gap-2"
            value={type}
            onValueChange={(value) => setType(value as FeedbackType)}
          >
            {FEEDBACK_TYPES.map((value) => (
              <Radio.Root
                key={value}
                value={value}
                aria-label={TYPES[value].label}
                className="flex h-9 cursor-pointer items-center justify-center rounded-xl text-sm ring-1 ring-black/10 transition-shadow outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-11 data-checked:font-medium data-checked:ring-2 data-checked:ring-ink"
              >
                {TYPES[value].label}
              </Radio.Root>
            ))}
          </RadioGroup>
          <div className="space-y-2">
            <Label htmlFor="feedback-message">Message</Label>
            <Textarea
              id="feedback-message"
              className="max-h-60 min-h-28"
              value={message}
              // Edits made now would be lost once it is sent.
              readOnly={sending}
              maxLength={MAX_FEEDBACK_LENGTH}
              placeholder={TYPES[type].placeholder}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
          <ScreenshotField
            file={screenshot}
            onChange={setScreenshot}
            disabled={sending}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={sending || !message.trim()}>
              {sending ? "Sending…" : "Send"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
