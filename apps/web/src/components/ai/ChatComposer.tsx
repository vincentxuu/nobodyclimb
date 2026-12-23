'use client'

import { ArrowUp, Square } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { type RefObject, useLayoutEffect, useRef } from 'react'

interface ChatComposerProps {
  value: string
  onChange: (text: string) => void
  onSend: (text: string) => void
  onStop: () => void
  busy: boolean
  inputRef?: RefObject<HTMLTextAreaElement | null>
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  inputRef,
}: ChatComposerProps) {
  const t = useTranslations('Chat')
  const localRef = useRef<HTMLTextAreaElement>(null)
  const ref = inputRef ?? localRef
  const label = busy ? t('stopAria') : t('sendAria')

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 120) + 'px'
  }, [value, ref])

  const submit = () => {
    if (!busy && value.trim()) onSend(value)
  }

  return (
    <div className="flex items-end gap-2 rounded-2xl border border-border bg-background py-2 pl-4 pr-2 focus-within:ring-1 focus-within:ring-foreground/40">
      <textarea
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return
          event.preventDefault()
          submit()
        }}
        rows={1}
        placeholder={t('inputPlaceholderPage')}
        aria-label={t('inputAria')}
        className="min-w-0 flex-1 resize-none bg-transparent py-2 text-base leading-6 outline-hidden placeholder:text-muted-foreground sm:text-sm sm:leading-6"
      />
      <button
        type="button"
        onClick={busy ? onStop : submit}
        disabled={!busy && !value.trim()}
        title={label}
        aria-label={label}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:opacity-80 disabled:opacity-40"
      >
        {busy ? (
          <Square aria-hidden="true" className="size-3.5 fill-current" />
        ) : (
          <ArrowUp aria-hidden="true" className="size-5" />
        )}
      </button>
    </div>
  )
}
