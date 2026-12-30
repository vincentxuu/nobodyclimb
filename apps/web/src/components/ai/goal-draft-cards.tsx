'use client'

import type { GoalDraft, GoalDraftCard } from '@nobodyclimb/schemas'
import { goalDraftSchema, reviewGoalGradeEdit } from '@nobodyclimb/schemas'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Plus, RefreshCcw, TrendingUp, Trophy, XCircle } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  checkGoalDraftOutcome,
  confirmGoalDraft,
  discardGoalDraft,
  getApiErrorStatus,
  undoGoalDraft,
} from '@/lib/api/ai'
import { ownsChat, useChatOwner } from '@/lib/chat/owner'
import { cn } from '@/lib/utils'
import { PreviewDiffCard } from './preview-diff-card'

// 目標變更草稿卡：
// 1. 依 action 顯示標題與目標；建立 / 更新進度的欄位可編輯後再確認
// 2. 確認（POST /goals/drafts/:id/confirm）成功後可復原（/undo）
// 3. 放棄（/discard）、過期、錯誤提示；按鈕防重複送出
// 4. 錯誤依 HTTP 狀態碼對應在地化文案，不直接顯示後端 message；
//    410 / 409 / 404 代表這張草稿已無法再操作，轉為唯讀的終止狀態
// 票證（approval_token / undo_token）只在記憶體與 API 間傳遞，不 log、不進聊天歷史

// expired：後端回 410；closed：後端回 409 / 404（已在別處處理、目標已變更或不存在），皆為唯讀終止狀態
type DraftUiStatus = 'idle' | 'confirmed' | 'discarded' | 'undone' | 'expired' | 'closed' | 'denied'
type PendingAction = 'confirm' | 'discard' | 'undo' | null

const GOAL_TYPES = ['grade', 'route', 'volume', 'custom'] as const
type GoalType = (typeof GOAL_TYPES)[number]

function isGoalType(value: string): value is GoalType {
  return (GOAL_TYPES as readonly string[]).includes(value)
}

// 無法解析的到期時間視為已過期（與 mobile 一致，避免送出必定失敗的請求）
function isExpired(expiresAt: string): boolean {
  const time = Date.parse(expiresAt)
  return !Number.isFinite(time) || time <= Date.now()
}

type Translate = (key: string) => string

// HTTP 狀態碼 → 卡片狀態與在地化錯誤文案（後端 message 為繁中字串，不直接顯示）
function toErrorPatch(
  action: Exclude<PendingAction, null>,
  status: number | null,
  t: Translate
): Partial<DraftState> {
  if (action === 'undo') {
    // 復原票證已失效：清掉票證，停在已確認狀態，不再顯示復原按鈕
    if (status === 409) return { undoToken: undefined, error: t('drafts.errors.conflict') }
    if (status === 410) return { undoToken: undefined, error: t('drafts.errors.undoExpired') }
    if (status === 404) return { undoToken: undefined, error: t('drafts.errors.notFound') }
    return { error: t('drafts.errors.action') }
  }
  if (status === 410) return { status: 'expired', error: t('drafts.errors.expired') }
  if (status === 409) return { status: 'closed', error: t('drafts.errors.alreadyHandled') }
  if (status === 404) return { status: 'closed', error: t('drafts.errors.notFound') }
  if (status === 400) return { error: t('drafts.errors.invalid') }
  return { error: t('drafts.errors.action') }
}

interface GoalDraftCardsProps {
  drafts: GoalDraftCard[]
  onInvalidCard?: (card: GoalDraftCard) => void
  onAccessDenied?: () => void
  className?: string
}

export function GoalDraftCards({
  drafts,
  className,
  onInvalidCard,
  onAccessDenied,
}: GoalDraftCardsProps) {
  if (drafts.length === 0) return null
  return (
    <div className={cn('not-prose space-y-2', className)}>
      {drafts.map((draft) => (
        <DraftCard
          key={draft.id}
          card={draft}
          onInvalidCard={onInvalidCard}
          onAccessDenied={onAccessDenied}
        />
      ))}
    </div>
  )
}

// 浮動視窗收合會卸載卡片；狀態只跟著當前訊息物件存活，不能寫進聊天歷史。
interface DraftState {
  status: DraftUiStatus
  pending: PendingAction
  error: string | null
  payload?: GoalDraft
  undoToken?: string
}

function createCardStore(payload: GoalDraft, owner: string | undefined) {
  let state: DraftState = { status: 'idle', pending: null, error: null, payload }
  const listeners = new Set<() => void>()
  return {
    owner,
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    update(patch: Partial<DraftState>) {
      if (state.status === 'denied') return
      state = { ...state, ...patch }
      for (const notify of listeners) notify()
    },
  }
}

const cardStores = new WeakMap<GoalDraftCard, ReturnType<typeof createCardStore>>()

function getCardStore(card: GoalDraftCard, owner: string | undefined) {
  const current = cardStores.get(card)
  if (current) return current
  const store = createCardStore(card.payload, owner)
  cardStores.set(card, store)
  return store
}

export function DraftCard({
  card,
  onInvalidCard,
  onAccessDenied,
}: {
  card: GoalDraftCard
  onAccessDenied?: () => void
  onInvalidCard?: GoalDraftCardsProps['onInvalidCard']
}) {
  const t = useTranslations('Chat')
  const locale = useLocale()
  const queryClient = useQueryClient()
  const owner = useChatOwner()
  const store = getCardStore(card, owner)
  const {
    status,
    pending,
    error,
    payload = card.payload,
    undoToken,
  } = useSyncExternalStore(store.subscribe, store.read, store.read)
  const setPayload = useCallback((payload: GoalDraft) => store.update({ payload }), [store])

  // 過期狀態：先算一次，再於到期時翻轉
  const [expired, setExpired] = useState(() => isExpired(card.expires_at))
  useEffect(() => {
    if (expired) return
    const time = Date.parse(card.expires_at)
    if (!Number.isFinite(time)) return
    const delay = Math.max(time - Date.now(), 0)
    const timer = setTimeout(() => setExpired(true), delay)
    return () => clearTimeout(timer)
  }, [card.expires_at, expired])

  const busy = pending !== null
  const isDraft = status === 'idle' && !expired
  const canEdit = isDraft && !busy
  const review =
    canEdit && payload.action === 'create' ? reviewGoalGradeEdit(card.payload, payload) : null

  const runAction = useCallback(
    async (action: Exclude<PendingAction, null>, run: () => Promise<void>) => {
      if (!ownsChat(store.owner) || store.read().pending || store.read().status === 'denied') return
      store.update({ pending: action, error: null })
      try {
        try {
          await run()
        } catch (error) {
          const status = getApiErrorStatus(error)
          if (
            !store.owner ||
            !ownsChat(store.owner) ||
            action === 'confirm' ||
            status === 401 ||
            status === 403
          )
            throw error
          const completed = await checkGoalDraftOutcome(store.owner, card.id, action, error)
          if (!ownsChat(store.owner)) return
          if (!completed) throw error
          store.update({ status: action === 'undo' ? 'undone' : 'discarded', undoToken: undefined })
        }
        if (!ownsChat(store.owner)) return
        void queryClient.invalidateQueries({ queryKey: ['goals'] })
        if (action !== 'discard') {
          void queryClient.invalidateQueries({ queryKey: ['coaching-analysis'] })
        }
      } catch (err) {
        if (!ownsChat(store.owner)) return
        const status = getApiErrorStatus(err)
        if (status === 401 || status === 403) {
          // 這張票證不能在聊天收合再開後重用。本人頁另會清除兩份清單。
          store.update({
            status: 'denied',
            pending: null,
            payload: undefined,
            undoToken: undefined,
            error: null,
          })
          onAccessDenied?.()
          return
        }
        const patch = toErrorPatch(action, status, t)
        store.update(patch)
        if (patch.status === 'closed' || patch.status === 'expired') {
          void queryClient.invalidateQueries({ queryKey: ['goals'] })
          onInvalidCard?.(card)
        }
      } finally {
        store.update({ pending: null })
      }
    },
    [store, queryClient, t, card, onInvalidCard, onAccessDenied]
  )

  const handleConfirm = useCallback(() => {
    if (!canEdit) return
    // 清掉字串欄位的首尾空白；空字串轉為 undefined（optional 欄位）
    const cleaned = cleanPayload(payload)
    setPayload(cleaned)
    // 欄位檢查：必填留空直接提示，不送請求
    if (!payloadIsValid(cleaned)) {
      store.update({ error: t('drafts.errors.required') })
      return
    }
    // 共用契約最終把關（日期格式等）
    if (!goalDraftSchema.safeParse(cleaned).success) {
      store.update({ error: t('drafts.errors.invalid') })
      return
    }
    void runAction('confirm', async () => {
      const confirmation = await confirmGoalDraft(card.id, {
        approval_token: card.approval_token,
        payload: cleaned,
      })
      if (!ownsChat(store.owner)) return
      store.update({ status: 'confirmed', undoToken: confirmation.undo_token })
    })
  }, [canEdit, card.id, card.approval_token, payload, runAction, t, store, setPayload])

  const handleDiscard = useCallback(() => {
    if (!canEdit) return
    void runAction('discard', async () => {
      await discardGoalDraft(card.id, card.approval_token)
      if (!ownsChat(store.owner)) return
      store.update({ status: 'discarded' })
    })
  }, [canEdit, card.id, card.approval_token, runAction, store])

  const handleUndo = useCallback(() => {
    if (status !== 'confirmed' || busy) return
    const token = store.read().undoToken
    if (!token) return
    void runAction('undo', async () => {
      await undoGoalDraft(card.id, token)
      if (!ownsChat(store.owner)) return
      store.update({ status: 'undone', undoToken: undefined })
    })
  }, [busy, card.id, runAction, status, store])

  if (!owner || store.owner !== owner) return null
  if (status === 'denied')
    return (
      <p className="text-sm text-destructive" role="alert">
        {t('drafts.errors.notFound')}
      </p>
    )
  const actionLabel = t(`drafts.action.${card.payload.action}`)

  return (
    <div
      role="group"
      aria-label={actionLabel}
      className={cn(
        'rounded-xl border bg-card text-foreground shadow-sm',
        isDraft ? 'border-dashed border-muted-foreground' : 'border-solid border-border'
      )}
    >
      {/* 標題列：動作 + 目標名稱 + 過期時間 */}
      <div className="flex min-w-0 items-start gap-2 border-b border-border px-3 py-2.5">
        <span
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
            card.payload.action === 'create' && 'bg-primary/10 text-primary',
            card.payload.action === 'progress' && 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
            card.payload.action === 'achieve' &&
              'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400'
          )}
          aria-hidden="true"
        >
          {card.payload.action === 'create' && <Plus className="h-4 w-4" />}
          {card.payload.action === 'progress' && <TrendingUp className="h-4 w-4" />}
          {card.payload.action === 'achieve' && <Trophy className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight">{actionLabel}</p>
          {card.payload.action !== 'create' && card.goal_title && (
            <p className="truncate text-xs text-muted-foreground">{card.goal_title}</p>
          )}
        </div>
        {isDraft && <ExpiryHint expiresAt={card.expires_at} locale={locale} />}
      </div>

      {/* 內容：可編輯欄位或摘要（payload 為本地可編輯副本，確認後唯讀顯示使用者送出的版本） */}
      <div className="space-y-2.5 px-3 py-2.5">
        {isDraft && (
          <div className="space-y-1 text-xs leading-5">
            <p className="font-medium">
              <span aria-hidden="true">✦ </span>
              {t('drafts.pendingNotice')}
            </p>
            <p className="text-muted-foreground">
              {t(card.payload.action === 'create' ? 'drafts.createBasis' : 'drafts.changeBasis')}
            </p>
          </div>
        )}
        {card.payload.action === 'create' && payload.action === 'create' && (
          <>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <select
                disabled={!canEdit}
                aria-label={t('drafts.fields.goalType')}
                className="max-w-full rounded-md bg-muted px-2 py-1 text-foreground"
                value={payload.goal_type}
                onChange={(event) => {
                  const value = event.target.value
                  if (isGoalType(value)) setPayload({ ...payload, goal_type: value })
                }}
              >
                {GOAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`drafts.goalTypes.${type}`)}
                  </option>
                ))}
              </select>
              {!canEdit && payload.target_date && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                  {payload.target_date}
                </span>
              )}
            </div>
            <DraftField
              label={t('drafts.fields.title')}
              value={payload.title}
              onChange={canEdit ? (v) => setPayload({ ...payload, title: v }) : undefined}
              disabled={!canEdit}
            />
            <DraftField
              label={t('drafts.fields.target')}
              value={payload.target}
              onChange={canEdit ? (v) => setPayload({ ...payload, target: v }) : undefined}
              disabled={!canEdit}
            />
            {review?.title && (
              <p role="status" className="text-xs text-foreground">
                {t('drafts.reviewGradeTitle')}
              </p>
            )}
            {(canEdit || payload.notes) && (
              <DraftField
                label={t('drafts.fields.notes')}
                value={payload.notes ?? ''}
                onChange={
                  canEdit ? (v) => setPayload({ ...payload, notes: v || undefined }) : undefined
                }
                disabled={!canEdit}
                multiline
              />
            )}
            {review?.notes && (
              <p role="status" className="text-xs text-foreground">
                {t('drafts.reviewGradeNotes')}
              </p>
            )}
            {canEdit && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="shrink-0">{t('drafts.fields.targetDate')}</span>
                <input
                  type="date"
                  value={payload.target_date ?? ''}
                  onChange={(e) =>
                    setPayload({ ...payload, target_date: e.target.value || undefined })
                  }
                  className="min-w-0 flex-1 dark:[color-scheme:dark] rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
                />
              </label>
            )}
          </>
        )}

        {card.preview && isDraft && (
          <PreviewDiffCard
            preview={card.preview}
            proposedValue={payload.action === 'progress' ? payload.current_value.trim() : undefined}
          />
        )}

        {card.payload.action === 'progress' &&
          payload.action === 'progress' &&
          (isDraft || (status === 'confirmed' && undoToken)) && (
            <DraftField
              label={
                isDraft && card.preview ? t('drafts.preview.edit') : t('drafts.fields.currentValue')
              }
              value={isDraft ? payload.current_value : payload.current_value.trim()}
              onChange={canEdit ? (v) => setPayload({ ...payload, current_value: v }) : undefined}
              disabled={!canEdit}
            />
          )}

        {card.payload.action === 'achieve' && isDraft && (
          <p className="text-xs text-muted-foreground">{t('drafts.achieveHint')}</p>
        )}
      </div>

      {/* 操作列 */}
      <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
        {isDraft && (
          <>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {pending === 'confirm' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {pending === 'confirm' ? t('drafts.confirming') : t('drafts.confirm')}
            </button>
            <button
              type="button"
              onClick={handleDiscard}
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              {pending === 'discard' && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              {t('drafts.discard')}
            </button>
          </>
        )}

        {status === 'confirmed' && (
          <>
            <StatusBadge
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              label={t('drafts.statusConfirmed')}
            />
            {/* 復原票證失效（409 / 410 / 404）後不再顯示，避免重複送出必定失敗的請求 */}
            {undoToken && (
              <button
                type="button"
                onClick={handleUndo}
                disabled={busy}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                {pending === 'undo' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {pending === 'undo' ? t('drafts.undoing') : t('drafts.undo')}
              </button>
            )}
          </>
        )}

        {status === 'discarded' && (
          <StatusBadge
            icon={<XCircle className="h-3.5 w-3.5" />}
            label={t('drafts.statusDiscarded')}
          />
        )}
        {status === 'undone' && (
          <StatusBadge
            icon={<RefreshCcw className="h-3.5 w-3.5" />}
            label={t('drafts.statusUndone')}
          />
        )}
        {((expired && status === 'idle') || status === 'expired') && (
          <StatusBadge icon={<XCircle className="h-3.5 w-3.5" />} label={t('drafts.expired')} />
        )}
      </div>

      {error && (
        <p role="alert" className="px-3 pb-3 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function StatusBadge({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      {icon}
      {label}
    </span>
  )
}

// 有效期限提示（locale 時間格式）；票證不顯示
function ExpiryHint({ expiresAt, locale }: { expiresAt: string; locale: string }) {
  const t = useTranslations('Chat')
  const time = Date.parse(expiresAt)
  if (!Number.isFinite(time)) return null
  const formatted = new Intl.DateTimeFormat(locale, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(time)
  return (
    <span className="max-w-[50%] text-right text-[11px] text-muted-foreground">
      {t('drafts.expiresAt', { time: formatted })}
    </span>
  )
}

function DraftField({
  label,
  value,
  onChange,
  disabled,
  multiline = false,
}: {
  label: string
  value: string
  onChange?: (value: string) => void
  disabled?: boolean
  multiline?: boolean
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {multiline ? (
        <textarea
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          disabled={disabled}
          rows={2}
          className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-70"
        />
      ) : (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          disabled={disabled}
          className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-70"
        />
      )}
    </label>
  )
}

// 字串欄位 trim；optional 欄位空字串轉 undefined
function cleanPayload(payload: GoalDraft): GoalDraft {
  if (payload.action === 'create') {
    return {
      ...payload,
      title: payload.title.trim(),
      target: payload.target.trim(),
      ...(payload.notes !== undefined ? { notes: payload.notes.trim() || undefined } : {}),
    }
  }
  if (payload.action === 'progress') {
    return { ...payload, current_value: payload.current_value.trim() }
  }
  return payload
}

// 必填欄位檢查（zod 的錯誤訊息來自共用契約、非使用者語系，這裡先自行擋下必填）
function payloadIsValid(payload: GoalDraft): boolean {
  if (payload.action === 'create') return payload.title !== '' && payload.target !== ''
  if (payload.action === 'progress') return payload.current_value !== ''
  return true
}
