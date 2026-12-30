/**
 * 目標變更草稿卡片：顯示動作與目標，確認前欄位可編輯，可放棄，確認後可復原
 *
 * 票證只用於本次 API 操作並留在記憶體，不記錄、不存入聊天歷史。
 */
import {
  BORDER_RADIUS,
  FONT_SIZE,
  SEMANTIC_COLORS,
  SPACING,
  WB_COLORS,
} from '@nobodyclimb/constants'
import type { GoalDraft, GoalDraftCard as GoalDraftCardType } from '@nobodyclimb/schemas'
import { reviewGoalGradeEdit } from '@nobodyclimb/schemas'
import { useQueryClient } from '@tanstack/react-query'
import { Flag, Target, TrendingUp, Undo2 } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, TextInput, useColorScheme, View } from 'react-native'
import { Button, Text } from '@/components/ui'
import {
  checkGoalDraftOutcome,
  confirmGoalDraft,
  discardGoalDraft,
  GOAL_DRAFT_ERROR_MESSAGES,
  getGoalDraftErrorOutcome,
  isGoalDraftExpired,
  undoGoalDraft,
} from '@/lib/ai/goalDrafts'
import { draftOwner, goalAccessDenied, refreshGoalLists } from '@/lib/hooks/usePendingGoalDrafts'
import { useAuthStore } from '@/store/authStore'
import { PreviewDiffCard } from './PreviewDiffCard'

type CardStatus =
  | 'pending'
  | 'confirming'
  | 'discarding'
  | 'confirmed'
  | 'undoing'
  | 'discarded'
  | 'undone'
  // 後端回 409 / 404：已在別處處理、目標已變更或不存在，唯讀終止狀態
  | 'closed'
  | 'denied'

type GoalType = Extract<GoalDraft, { action: 'create' }>['goal_type']

/** 使用者編輯中的欄位值；存在父層的每則訊息草稿狀態，modal 關閉再打開不會遺失 */
export type GoalDraftFields = {
  goalType: GoalType
  title: string
  target: string
  notes: string
  targetDate: string
  currentValue: string
}

export type GoalDraftState = {
  status: CardStatus
  undoToken?: string
  confirmedTitle?: string
  expired?: boolean
  /** 終止狀態（closed、復原票證失效）的說明，modal 重開後仍要顯示 */
  notice?: string
  fields?: GoalDraftFields
}

function initialFields(payload: GoalDraft): GoalDraftFields {
  return {
    goalType: payload.action === 'create' ? payload.goal_type : 'custom',
    title: payload.action === 'create' ? payload.title : '',
    target: payload.action === 'create' ? payload.target : '',
    notes: payload.action === 'create' ? (payload.notes ?? '') : '',
    targetDate: payload.action === 'create' ? (payload.target_date ?? '') : '',
    currentValue: payload.action === 'progress' ? payload.current_value : '',
  }
}

// 觸控目標至少 44pt：chip 外觀高度 40，hitSlop 上下各補 4
const CHIP_MIN_HEIGHT = SPACING[10]
const CHIP_HIT_SLOP = { top: SPACING.xs, bottom: SPACING.xs, left: 0, right: 0 }

const ACTION_LABELS: Record<GoalDraft['action'], string> = {
  create: '新增目標',
  progress: '記錄進度',
  achieve: '標記完成',
}

const CONFIRM_LABELS: Record<GoalDraft['action'], string> = {
  create: '確認建立',
  progress: '確認記錄',
  achieve: '確認完成',
}

const DONE_LABELS: Record<GoalDraft['action'], string> = {
  create: '已建立目標',
  progress: '已記錄進度',
  achieve: '已標記完成',
}

const GOAL_TYPE_OPTIONS: {
  value: Extract<GoalDraft, { action: 'create' }>['goal_type']
  label: string
}[] = [
  { value: 'grade', label: '難度' },
  { value: 'route', label: '路線' },
  { value: 'volume', label: '訓練量' },
  { value: 'custom', label: '自訂' },
]

function formatExpiresAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`
}

function isValidTargetDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

export function GoalDraftCard({
  ownsSession,
  draft,
  state,
  onStateChange,
}: {
  ownsSession: () => boolean
  draft: GoalDraftCardType
  state?: GoalDraftState
  onStateChange?: (id: string, state: GoalDraftState) => void
}) {
  const queryClient = useQueryClient()
  const colorScheme = useColorScheme()
  const isDark = colorScheme === 'dark'
  const payload = draft.payload
  const action = payload.action

  const [localState, setLocalState] = useState<GoalDraftState>({ status: 'pending' })
  const current = localState.status === 'denied' ? localState : (state ?? localState)
  const { status, undoToken, confirmedTitle, expired, notice } = current
  const fields = current.fields ?? initialFields(payload)
  const { goalType, title, target, notes, targetDate, currentValue } = fields
  // 狀態切換一律帶著已編輯的欄位；本地與父層同步更新（父層未回灌 state 時仍可運作）
  const denied = useRef(false)
  const transition = (next: GoalDraftState) => {
    // 舊畫面可在帳號切換後才收到回應，不再交付票證或通知父層重讀。
    if (!ownsSession() || denied.current) return
    denied.current = next.status === 'denied'
    const merged: GoalDraftState = denied.current ? next : { fields, ...next }
    setLocalState(merged)
    onStateChange?.(draft.id, merged)
  }
  const updateFields = (patch: Partial<GoalDraftFields>) => {
    transition({ ...current, fields: { ...fields, ...patch } })
  }
  const setGoalType = (value: GoalType) => updateFields({ goalType: value })
  const setTitle = (value: string) => updateFields({ title: value })
  const setTarget = (value: string) => updateFields({ target: value })
  const setNotes = (value: string) => updateFields({ notes: value })
  const setTargetDate = (value: string) => updateFields({ targetDate: value })
  const setCurrentValue = (value: string) => updateFields({ currentValue: value })
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [timeExpired, setTimeExpired] = useState(() => isGoalDraftExpired(draft))
  const busyRef = useRef(false)

  const isPending = status === 'pending'
  const isExpired = expired || timeExpired
  const isBusy = status === 'confirming' || status === 'discarding' || status === 'undoing'
  const isDraft = isPending || status === 'confirming' || status === 'discarding'
  const showDraftHint = isDraft && !isExpired
  const isEditable = isPending && !isExpired
  const review = isEditable
    ? reviewGoalGradeEdit(payload, { goal_type: goalType, target, title, notes })
    : null

  // 固定到期時刻即可；過期後不再排程。
  useEffect(() => {
    if (!showDraftHint) return
    const remaining = Date.parse(draft.expires_at) - Date.now()
    const timer = setTimeout(() => setTimeExpired(true), Math.max(0, remaining))
    return () => clearTimeout(timer)
  }, [draft.expires_at, showDraftHint])

  const theme = {
    container: isDark ? WB_COLORS[90] : WB_COLORS[5],
    border: isDark ? WB_COLORS[70] : SEMANTIC_COLORS.border,
    text: isDark ? WB_COLORS[0] : SEMANTIC_COLORS.textMain,
    muted: isDark ? WB_COLORS[30] : SEMANTIC_COLORS.textSubtle,
    inputBg: isDark ? WB_COLORS[100] : SEMANTIC_COLORS.cardBg,
    inputBorder: isDark ? WB_COLORS[50] : SEMANTIC_COLORS.textSubtle,
    chipBg: isDark ? WB_COLORS[100] : SEMANTIC_COLORS.cardBg,
    chipSelectedBg: isDark ? WB_COLORS[0] : SEMANTIC_COLORS.textMain,
    chipSelectedText: isDark ? WB_COLORS[100] : WB_COLORS[0],
  }

  const goalDisplay =
    action === 'create'
      ? confirmedTitle || title.trim() || '新目標'
      : (draft.goal_title ?? '你的目標')

  function buildPayload(): GoalDraft | null {
    if (action === 'create') {
      const trimmedTitle = title.trim()
      const trimmedTarget = target.trim()
      const trimmedDate = targetDate.trim()
      if (!trimmedTitle) return fail('請填寫目標名稱。')
      if (!trimmedTarget) return fail('請填寫目標內容。')
      if (trimmedDate && !isValidTargetDate(trimmedDate)) {
        return fail('目標日期格式需為 YYYY-MM-DD 且是有效日期。')
      }
      return {
        action: 'create',
        goal_type: goalType,
        title: trimmedTitle,
        target: trimmedTarget,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(trimmedDate ? { target_date: trimmedDate } : {}),
      }
    }
    if (action === 'progress') {
      if (!currentValue.trim()) return fail('請填寫目前進度。')
      return { action: 'progress', goal_id: payload.goal_id, current_value: currentValue.trim() }
    }
    return { action: 'achieve', goal_id: payload.goal_id }
  }

  function fail(message: string): null {
    setErrorMessage(message)
    return null
  }

  function finishAction(scope: 'pending' | 'all') {
    if (denied.current) return
    busyRef.current = false
    const owner = draftOwner(useAuthStore.getState())
    if (owner && ownsSession()) void refreshGoalLists(queryClient, owner, scope)
  }

  async function handleConfirm() {
    if (!ownsSession() || busyRef.current || !isEditable) return
    const nextPayload = buildPayload()
    if (!nextPayload) return
    busyRef.current = true
    setErrorMessage(null)
    transition({ status: 'confirming' })
    try {
      const confirmation = await confirmGoalDraft(draft.id, draft.approval_token, nextPayload)
      transition({
        status: 'confirmed',
        undoToken: confirmation.undo_token,
        confirmedTitle: title.trim(),
      })
    } catch (error) {
      if (!ownsSession()) return
      if (goalAccessDenied(error)) transition({ status: 'denied' })
      else handleDraftError(error, 'confirm')
    } finally {
      finishAction('all')
    }
  }

  // confirm / discard 失敗：410 → 過期唯讀；409 / 404 → 終止狀態；其餘停在可編輯狀態供重試
  function handleDraftError(error: unknown, kind: 'confirm' | 'discard') {
    const outcome = getGoalDraftErrorOutcome(error, kind)
    if (outcome.kind === 'closed') {
      transition({ status: 'closed', notice: outcome.message })
      return
    }
    transition({ status: 'pending', expired: outcome.kind === 'expired' })
    setErrorMessage(outcome.kind === 'expired' ? null : outcome.message)
  }

  // 只在原帳號仍有效時核對結果。查不到時仍依第一次失敗的狀態提示。
  async function completed(action: 'undo' | 'discard', error: unknown) {
    const owner = useAuthStore.getState().user?.id
    if (!owner || !ownsSession()) return false
    if (goalAccessDenied(error)) {
      transition({ status: 'denied' })
      return false
    }
    try {
      return await checkGoalDraftOutcome(owner, draft.id, action, error)
    } catch (failure) {
      if (goalAccessDenied(failure)) transition({ status: 'denied' })
      return false
    }
  }

  async function handleDiscard() {
    if (!ownsSession() || busyRef.current || !isEditable) return
    busyRef.current = true
    setErrorMessage(null)
    transition({ status: 'discarding' })
    try {
      await discardGoalDraft(draft.id, draft.approval_token)
      transition({ status: 'discarded' })
    } catch (error) {
      if (!ownsSession()) return
      if (await completed('discard', error)) transition({ status: 'discarded' })
      else if (ownsSession() && !denied.current) handleDraftError(error, 'discard')
    } finally {
      finishAction('pending')
    }
  }

  async function handleUndo() {
    if (!ownsSession() || busyRef.current || !undoToken) return
    busyRef.current = true
    setErrorMessage(null)
    transition({ status: 'undoing', confirmedTitle, undoToken })
    try {
      await undoGoalDraft(draft.id, undoToken)
      transition({ status: 'undone', confirmedTitle })
    } catch (error) {
      if (!ownsSession()) return
      if (await completed('undo', error)) {
        transition({ status: 'undone', confirmedTitle })
        return
      }
      if (!ownsSession() || denied.current) return
      const outcome = getGoalDraftErrorOutcome(error, 'undo')
      if (outcome.kind === 'retry') {
        transition({ status: 'confirmed', confirmedTitle, undoToken })
        setErrorMessage(outcome.message)
      } else {
        // 409 / 410 / 404：復原票證已失效，清掉票證並停在已確認的終止狀態，按鈕不再出現
        transition({ status: 'confirmed', confirmedTitle, notice: outcome.message })
      }
    } finally {
      finishAction('all')
    }
  }

  if (status === 'denied') {
    return (
      <Text accessibilityRole="alert" color="error">
        {GOAL_DRAFT_ERROR_MESSAGES.notFound}
      </Text>
    )
  }

  const ActionIcon = action === 'create' ? Target : action === 'progress' ? TrendingUp : Flag

  const renderField = (
    label: string,
    value: string,
    onChangeText: (text: string) => void,
    accessibilityLabel: string,
    options: {
      placeholder?: string
      multiline?: boolean
      autoCapitalize?: 'none' | 'sentences'
    } = {}
  ) => (
    <View style={styles.field}>
      <Text variant="caption" fontWeight="600" style={{ color: theme.muted }}>
        {label}
      </Text>
      <TextInput
        style={[
          styles.input,
          {
            color: theme.text,
            backgroundColor: theme.inputBg,
            borderColor: theme.inputBorder,
          },
        ]}
        value={value}
        onChangeText={(text) => {
          onChangeText(text)
          if (errorMessage) setErrorMessage(null)
        }}
        editable={isEditable}
        placeholder={options.placeholder}
        placeholderTextColor={theme.muted}
        accessibilityLabel={accessibilityLabel}
        multiline={options.multiline}
        autoCapitalize={options.autoCapitalize ?? 'sentences'}
      />
    </View>
  )

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.container,
          borderColor: showDraftHint ? theme.inputBorder : theme.border,
          borderStyle: showDraftHint ? 'dashed' : 'solid',
        },
      ]}
    >
      <View style={styles.header}>
        <ActionIcon size={16} color={theme.text} />
        <Text
          variant="small"
          fontWeight="700"
          numberOfLines={1}
          style={[styles.headerText, { color: theme.text }]}
        >
          {ACTION_LABELS[action]}：{goalDisplay}
        </Text>
      </View>

      {showDraftHint && (
        <View style={styles.field}>
          <Text variant="small" fontWeight="600" style={{ color: theme.text }}>
            ✦ 草稿 · 確認後才生效
          </Text>
          <Text variant="caption" style={{ color: theme.muted }}>
            {action === 'create' ? '依據你在對話中提出的目標' : '依據你的要求與原目標紀錄'}
          </Text>
        </View>
      )}

      {isDraft ? (
        <>
          {action === 'create' && (
            <>
              <View style={styles.field}>
                <Text variant="caption" fontWeight="600" style={{ color: theme.muted }}>
                  目標類型
                </Text>
                <View style={styles.chipRow}>
                  {GOAL_TYPE_OPTIONS.map((option) => {
                    const selected = goalType === option.value
                    return (
                      <Pressable
                        key={option.value}
                        hitSlop={CHIP_HIT_SLOP}
                        accessibilityRole="button"
                        disabled={!isEditable}
                        onPress={() => setGoalType(option.value)}
                        accessibilityLabel={option.label}
                        accessibilityState={{ selected, disabled: !isEditable }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? theme.chipSelectedBg : theme.chipBg,
                            borderColor: theme.inputBorder,
                            opacity: isEditable ? 1 : 0.55,
                          },
                        ]}
                      >
                        <Text
                          variant="small"
                          fontWeight="600"
                          style={{ color: selected ? theme.chipSelectedText : theme.text }}
                        >
                          {option.label}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
              </View>
              {renderField('目標名稱', title, setTitle, '目標名稱', {
                placeholder: '例如：完攀 5.11c',
              })}
              {renderField('目標內容', target, setTarget, '目標內容', {
                placeholder: '例如：5.11c',
              })}
              {review?.title && (
                <Text
                  accessibilityLiveRegion="polite"
                  variant="small"
                  style={{ color: theme.text }}
                >
                  目標名稱仍提到原本的難度，請確認是否要修改。
                </Text>
              )}
              {renderField('目標日期', targetDate, setTargetDate, '目標日期', {
                placeholder: 'YYYY-MM-DD（可留空）',
                autoCapitalize: 'none',
              })}
              {renderField('備註', notes, setNotes, '備註', {
                placeholder: '可留空',
                multiline: true,
              })}
              {review?.notes && (
                <Text
                  accessibilityLiveRegion="polite"
                  variant="small"
                  style={{ color: theme.text }}
                >
                  備註仍提到原本的難度，請確認是否要修改。
                </Text>
              )}
            </>
          )}

          {draft.preview && !isExpired && (
            <PreviewDiffCard preview={draft.preview} currentValue={currentValue} />
          )}

          {action === 'progress' &&
            renderField(
              draft.preview ? '新進度' : '目前進度',
              currentValue,
              setCurrentValue,
              draft.preview ? '新進度' : '目前進度',
              {
                placeholder: '例如：5.10d',
              }
            )}

          {isExpired ? (
            <Text variant="small" fontWeight="600" style={{ color: theme.text }}>
              這張草稿已過期，請讓 AI 重新產生。
            </Text>
          ) : (
            <Text variant="small" style={{ color: theme.muted }}>
              有效至 {formatExpiresAt(draft.expires_at)}
            </Text>
          )}

          {errorMessage && !isExpired && (
            <Text variant="small" fontWeight="600" style={{ color: theme.text }}>
              {errorMessage}
            </Text>
          )}

          {!isExpired && (
            <View style={styles.actions}>
              <Button
                variant="secondary"
                size="lg"
                style={styles.actionButton}
                disabled={isBusy}
                loading={status === 'discarding'}
                onPress={handleDiscard}
              >
                放棄
              </Button>
              <Button
                variant="primary"
                size="lg"
                style={styles.actionButton}
                disabled={isBusy}
                loading={status === 'confirming'}
                onPress={handleConfirm}
              >
                {CONFIRM_LABELS[action]}
              </Button>
            </View>
          )}
        </>
      ) : status === 'confirmed' || status === 'undoing' ? (
        <>
          <Text variant="small" fontWeight="600" style={{ color: theme.text }}>
            {DONE_LABELS[action]}
          </Text>
          {(notice || errorMessage) && (
            <Text variant="small" fontWeight="600" style={{ color: theme.text }}>
              {notice ?? errorMessage}
            </Text>
          )}
          {undoToken && (
            <View style={styles.actions}>
              <Button
                variant="secondary"
                size="lg"
                style={styles.actionButton}
                disabled={isBusy}
                loading={status === 'undoing'}
                leftIcon={Undo2}
                onPress={handleUndo}
              >
                復原
              </Button>
            </View>
          )}
        </>
      ) : (
        <Text variant="small" fontWeight="600" style={{ color: theme.muted }}>
          {status === 'closed'
            ? notice
            : status === 'discarded'
              ? '已放棄這張草稿'
              : '已復原這次變更'}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  headerText: {
    flexShrink: 1,
  },
  field: {
    gap: SPACING.xxs,
  },
  input: {
    minHeight: 40,
    borderWidth: 1,
    borderRadius: BORDER_RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.sm,
    fontSize: FONT_SIZE.base,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  chip: {
    minHeight: CHIP_MIN_HEIGHT,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: BORDER_RADIUS.full,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  actionButton: {
    flexGrow: 1,
    flexBasis: 110,
  },
})

export default GoalDraftCard
