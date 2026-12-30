'use client'

import type { UserMemory } from '@nobodyclimb/types'
import { useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import { Brain, Trash2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useState } from 'react'
import ProfilePageLayout from '@/components/profile/layout/ProfilePageLayout'
import ProfilePageTitle from '@/components/profile/ProfilePageTitle'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/loading-spinner'
import { useToast } from '@/components/ui/use-toast'
import { memoryAccessDenied, useAiMemory, useAiMemorySource } from '@/hooks/api/useAiMemory'
import { getDateFnsLocale } from '@/lib/date-locale'
import { useAuthStore } from '@/store/authStore'

const MEMORY_TYPE_LABEL_KEYS: Record<string, string> = {
  preference: 'memoryTypePreference',
  behavior: 'memoryTypeBehavior',
  fact: 'memoryTypeFact',
}

const MEMORY_TYPE_COLOR: Record<string, string> = {
  preference: 'bg-blue-100 text-blue-700',
  behavior: 'bg-purple-100 text-purple-700',
  fact: 'bg-emerald-100 text-emerald-700',
}

const MEMORY_KEY_LABEL_KEYS: Record<string, string> = {
  climbing_level: 'memoryKeyClimbingLevel',
  preferred_region: 'memoryKeyPreferredRegion',
  preferred_style: 'memoryKeyPreferredStyle',
  preferred_crag: 'memoryKeyPreferredCrag',
  goals: 'memoryKeyGoals',
  body_dimensions: 'memoryKeyBodyDimensions',
  preferred_transport: 'memoryKeyTransport',
  dietary_preference: 'memoryKeyDiet',
  usual_session_type: 'memoryKeySession',
}

export default function AiMemoryPage() {
  const owner = useAuthStore((state) =>
    state.status === 'signIn' && !state.isLoading ? state.user?.id : null
  )
  return owner ? <AccountMemory key={owner} owner={owner} /> : null
}

function AccountMemory({ owner }: { owner: string }) {
  const t = useTranslations('ProfilePage')
  const client = useQueryClient()
  const [denied, setDenied] = useState(false)
  const revoke = useCallback(() => setDenied(true), [])
  useEffect(() => {
    if (denied) client.removeQueries({ queryKey: ['ai-memory', owner] })
  }, [client, owner, denied])
  if (!denied) return <MemoryList owner={owner} onDenied={revoke} />
  return (
    <ProfilePageLayout>
      <div role="alert" className="mx-auto max-w-2xl px-4 py-6">
        {t('toastLoadFailed')}{' '}
        <Button variant="outline" onClick={() => setDenied(false)}>
          {t('retry')}
        </Button>
      </div>
    </ProfilePageLayout>
  )
}

function MemoryList({ owner, onDenied }: { owner: string; onDenied: () => void }) {
  const t = useTranslations('ProfilePage')
  const locale = useLocale()

  const { toast } = useToast()
  const [deleting, setDeleting] = useState<UserMemory | null>(null)
  const [editing, setDraft] = useState<{ memory: UserMemory; content: string } | null>(null)
  const [activeFilter, setActiveFilter] = useState<'all' | UserMemory['memory_type']>('all')
  const { list, update } = useAiMemory(owner)
  const { data, isLoading } = list
  useEffect(() => {
    if (memoryAccessDenied(list.error)) onDenied()
  }, [list.error, onDenied])
  const submit = (memory: UserMemory, content?: string) => {
    if (update.isPending) return
    update.mutate(
      { memory, content },
      {
        onSuccess: () => {
          setDraft(null)
          setDeleting(null)
          toast({
            description:
              content === undefined ? t('toastMemoryDeleted') : t('toastMemoryCorrected'),
          })
        },
        onError: (error) => {
          if (memoryAccessDenied(error)) return onDenied()
          const status = (error as { response?: { status?: number } }).response?.status
          const conflict = status === 409 || status === 404
          if (conflict) {
            setDraft(null)
            setDeleting(null)
          }
          toast({
            variant: 'destructive',
            description: conflict
              ? t('memoryConflict')
              : status === 400
                ? t('memoryInvalid')
                : content === undefined
                  ? t('toastDeleteFailedRetry')
                  : t('toastSaveFailed'),
          })
        },
      }
    )
  }

  const memories = data ?? []

  const stats = useMemo(() => {
    const counts = { preference: 0, behavior: 0, fact: 0 }
    for (const m of memories) {
      if (m.memory_type in counts) counts[m.memory_type]++
    }
    return counts
  }, [memories])

  const filteredMemories = useMemo(
    () =>
      activeFilter === 'all' ? memories : memories.filter((m) => m.memory_type === activeFilter),
    [memories, activeFilter]
  )

  // 背景重新整理若移除了正在修正的記憶，應恢復其他列的操作。
  const draft = filteredMemories.some((item) => item.id === editing?.memory.id && item.editable)
    ? editing
    : null

  return (
    <ProfilePageLayout>
      <div className="mx-auto max-w-2xl px-4 py-6">
        <ProfilePageTitle title={t('aiMemoryTitle')} subtitle={t('aiMemorySubtitle')} isAI />

        {list.isError ? (
          <div role="alert">
            {t('toastLoadFailed')}{' '}
            <Button variant="outline" onClick={() => list.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading ? (
          <div className="flex justify-center py-12">
            <LoadingSpinner />
          </div>
        ) : memories.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 py-12 text-center">
            <Brain className="mx-auto mb-3 h-8 w-8 text-gray-300" />
            <p className="text-sm text-gray-400">{t('aiMemoryEmpty')}</p>
            <p className="mx-auto mt-2 max-w-xs text-xs text-gray-300">{t('aiMemoryEmptyHint')}</p>
          </div>
        ) : (
          <>
            {/* 統計摘要 + 分類篩選 */}
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'all', label: t('aiMemoryFilterAll', { count: memories.length }) },
                  {
                    key: 'preference',
                    label: t('aiMemoryFilterPreference', { count: stats.preference }),
                  },
                  {
                    key: 'behavior',
                    label: t('aiMemoryFilterBehavior', { count: stats.behavior }),
                  },
                  { key: 'fact', label: t('aiMemoryFilterFact', { count: stats.fact }) },
                ] satisfies { key: 'all' | 'preference' | 'behavior' | 'fact'; label: string }[]
              ).map(({ key, label }) => (
                <button
                  key={key}
                  disabled={!!draft || update.isPending}
                  onClick={() => setActiveFilter(key)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    activeFilter === key
                      ? 'bg-gray-800 text-white'
                      : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredMemories.length === 0 ? (
              <div className="rounded-lg border border-dashed border-gray-200 py-8 text-center">
                <p className="text-sm text-gray-400">{t('aiMemoryFilterEmpty')}</p>
              </div>
            ) : (
              <ul className="space-y-3">
                {filteredMemories.map((memory) => (
                  <li
                    key={memory.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-gray-100 bg-white px-4 py-3 shadow-xs"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-gray-500">
                          {MEMORY_KEY_LABEL_KEYS[memory.memory_key]
                            ? t(MEMORY_KEY_LABEL_KEYS[memory.memory_key] as Parameters<typeof t>[0])
                            : memory.memory_key}
                        </span>
                        <Badge
                          className={`px-1.5 py-0 text-[10px] font-medium ${MEMORY_TYPE_COLOR[memory.memory_type] ?? ''}`}
                        >
                          {MEMORY_TYPE_LABEL_KEYS[memory.memory_type]
                            ? t(
                                MEMORY_TYPE_LABEL_KEYS[memory.memory_type] as Parameters<
                                  typeof t
                                >[0]
                              )
                            : memory.memory_type}
                        </Badge>
                        {memory.source === 'manual' && (
                          <span className="text-xs text-gray-600">{t('manualMemory')}</span>
                        )}
                      </div>
                      {draft?.memory.id === memory.id ? (
                        <form
                          className="space-y-2"
                          onSubmit={(event) => {
                            event.preventDefault()
                            if (draft.content.trim()) submit(draft.memory, draft.content.trim())
                          }}
                        >
                          <Input
                            variant="outline"
                            aria-label={t('correctMemory')}
                            maxLength={100}
                            required
                            disabled={update.isPending}
                            value={draft.content}
                            onChange={(event) =>
                              setDraft({ ...draft, content: event.target.value })
                            }
                          />
                          <p className="text-xs text-gray-600">{t('manualMemoryHint')}</p>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              type="submit"
                              disabled={
                                !draft.content.trim() ||
                                draft.content.trim() === draft.memory.content ||
                                update.isPending
                              }
                            >
                              {t('saveChanges')}
                            </Button>
                            <Button
                              size="sm"
                              type="button"
                              variant="outline"
                              disabled={update.isPending}
                              onClick={() => setDraft(null)}
                            >
                              {t('cancel')}
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <p className="break-words text-sm text-gray-800">{memory.content}</p>
                      )}
                      {memory.source_message_id && (
                        <MemorySource
                          key={`${memory.revision}-${memory.source_message_id}`}
                          memory={memory}
                          onDenied={onDenied}
                        />
                      )}
                      <p className="text-[11px] text-gray-400">
                        {t('memoryUpdated', {
                          time: formatDistanceToNow(new Date(memory.updated_at), {
                            addSuffix: true,
                            locale: getDateFnsLocale(locale),
                          }),
                        })}
                      </p>
                    </div>

                    {!draft && (
                      <>
                        {memory.editable && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={update.isPending}
                            onClick={() => setDraft({ memory, content: memory.content })}
                          >
                            {t('correctMemory')}
                          </Button>
                        )}
                        <Button
                          aria-label={t('deleteMemory')}
                          variant="ghost"
                          size="icon"
                          className="shrink-0 text-gray-500 hover:text-red-500"
                          disabled={update.isPending}
                          onClick={() => setDeleting(memory)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {/* 刪除確認 dialog */}
      <ConfirmDialog
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        title={t('deleteMemory')}
        message={t('confirmDeleteMemoryMessage')}
        confirmText={t('delete')}
        variant="danger"
        onConfirm={() => {
          if (deleting) submit(deleting)
        }}
        isLoading={update.isPending}
      />
    </ProfilePageLayout>
  )
}

type SourceProps = { memory: UserMemory; onDenied: () => void }
function MemorySource({ memory, onDenied }: SourceProps) {
  const t = useTranslations('ProfilePage')
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        className="text-left text-xs text-gray-700 underline underline-offset-2"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? t('hideMemorySource') : t('showMemorySource')}
      </button>
      {open && <SourceMessage memory={memory} onDenied={onDenied} />}
    </div>
  )
}

function SourceMessage({ memory, onDenied }: SourceProps) {
  const t = useTranslations('ProfilePage')
  const source = useAiMemorySource(memory)
  useEffect(() => {
    if (memoryAccessDenied(source.error)) onDenied()
  }, [source.error, onDenied])
  if (source.isError) {
    const status = (source.error as { response?: { status?: number } }).response?.status
    return (
      <p role="alert" className="text-xs text-red-700">
        {status === 409
          ? t('memoryConflict')
          : status === 404
            ? t('memorySourceMissing')
            : t('toastLoadFailed')}
      </p>
    )
  }
  if (source.isFetching || !source.data)
    return (
      <p role="status" className="text-xs">
        {t('loading')}
      </p>
    )
  return (
    <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-gray-300 pl-2 text-sm text-gray-700">
      {source.data.content}
    </blockquote>
  )
}
