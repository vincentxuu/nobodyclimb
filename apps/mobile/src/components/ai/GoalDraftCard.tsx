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
import { Flag, Target, TrendingUp, Undo2 } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, TextInput, useColorScheme, View } from 'react-native'
import { Button, Text } from '@/components/ui'
import {
  confirmGoalDraft,
  discardGoalDraft,
  getGoalDraftErrorMessage,
  isGoalDraftExpired,
  isGoalDraftExpiredError,
  undoGoalDraft,
} from '@/lib/ai/goalDrafts'

type CardStatus =
  | 'pending'
  | 'confirming'
  | 'discarding'
  | 'confirmed'
  | 'undoing'
  | 'discarded'
  | 'undone'

export type GoalDraftState = {
  status: CardStatus
  undoToken?: string
  confirmedTitle?: string
  expired?: boolean
}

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
  draft,
  state,
  onStateChange,
}: {
  draft: GoalDraftCardType
  state?: GoalDraftState
  onStateChange?: (id: string, state: GoalDraftState) => void
}) {
  const colorScheme = useColorScheme()
  const isDark = colorScheme === 'dark'
  const payload = draft.payload
  const action = payload.action

  const [localState, setLocalState] = useState<GoalDraftState>({ status: 'pending' })
  const { status, undoToken, confirmedTitle, expired } = state ?? localState
  const transition = (next: GoalDraftState) => {
    if (onStateChange) onStateChange(draft.id, next)
    else setLocalState(next)
  }
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [timeExpired, setTimeExpired] = useState(() => isGoalDraftExpired(draft))
  const busyRef = useRef(false)

  // create 欄位
  const [goalType, setGoalType] = useState<Extract<GoalDraft, { action: 'create' }>['goal_type']>(
    action === 'create' ? payload.goal_type : 'custom'
  )
  const [title, setTitle] = useState(action === 'create' ? payload.title : '')
  const [target, setTarget] = useState(action === 'create' ? payload.target : '')
  const [notes, setNotes] = useState(action === 'create' ? (payload.notes ?? '') : '')
  const [targetDate, setTargetDate] = useState(
    action === 'create' ? (payload.target_date ?? '') : ''
  )
  // progress 欄位
  const [currentValue, setCurrentValue] = useState(
    action === 'progress' ? payload.current_value : ''
  )

  const isPending = status === 'pending'
  const isExpired = expired || timeExpired
  const isBusy = status === 'confirming' || status === 'discarding' || status === 'undoing'
  const isEditable = isPending && !isExpired

  // 固定到期時刻即可；過期後不再排程。
  useEffect(() => {
    if (!isEditable) return
    const remaining = Date.parse(draft.expires_at) - Date.now()
    const timer = setTimeout(() => setTimeExpired(true), Math.max(0, remaining))
    return () => clearTimeout(timer)
  }, [draft.expires_at, isEditable])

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

  async function handleConfirm() {
    if (busyRef.current || !isEditable) return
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
      transition({ status: 'pending', expired: isGoalDraftExpiredError(error) })
      setErrorMessage(getGoalDraftErrorMessage(error))
    } finally {
      busyRef.current = false
    }
  }

  async function handleDiscard() {
    if (busyRef.current || !isEditable) return
    busyRef.current = true
    setErrorMessage(null)
    transition({ status: 'discarding' })
    try {
      await discardGoalDraft(draft.id, draft.approval_token)
      transition({ status: 'discarded' })
    } catch (error) {
      transition({ status: 'pending', expired: isGoalDraftExpiredError(error) })
      setErrorMessage(getGoalDraftErrorMessage(error))
    } finally {
      busyRef.current = false
    }
  }

  async function handleUndo() {
    if (busyRef.current || !undoToken) return
    busyRef.current = true
    setErrorMessage(null)
    transition({ status: 'undoing', confirmedTitle })
    try {
      await undoGoalDraft(draft.id, undoToken)
      transition({ status: 'undone', confirmedTitle })
    } catch (error) {
      transition({
        status: 'confirmed',
        confirmedTitle,
        undoToken: isGoalDraftExpiredError(error) ? undefined : undoToken,
      })
      setErrorMessage(getGoalDraftErrorMessage(error))
    } finally {
      busyRef.current = false
    }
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
      style={[styles.container, { backgroundColor: theme.container, borderColor: theme.border }]}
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

      {status === 'pending' || status === 'confirming' || status === 'discarding' ? (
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
              {renderField('目標日期', targetDate, setTargetDate, '目標日期', {
                placeholder: 'YYYY-MM-DD（可留空）',
                autoCapitalize: 'none',
              })}
              {renderField('備註', notes, setNotes, '備註', {
                placeholder: '可留空',
                multiline: true,
              })}
            </>
          )}

          {action === 'progress' &&
            renderField('目前進度', currentValue, setCurrentValue, '目前進度', {
              placeholder: '例如：5.10d',
            })}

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
                size="sm"
                style={styles.actionButton}
                disabled={isBusy}
                loading={status === 'discarding'}
                onPress={handleDiscard}
              >
                放棄
              </Button>
              <Button
                variant="primary"
                size="sm"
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
          {errorMessage && (
            <Text variant="small" fontWeight="600" style={{ color: theme.text }}>
              {errorMessage}
            </Text>
          )}
          <View style={styles.actions}>
            <Button
              variant="secondary"
              size="sm"
              style={styles.actionButton}
              disabled={isBusy || !undoToken}
              loading={status === 'undoing'}
              leftIcon={Undo2}
              onPress={handleUndo}
            >
              復原
            </Button>
          </View>
        </>
      ) : (
        <Text variant="small" fontWeight="600" style={{ color: theme.muted }}>
          {status === 'discarded' ? '已放棄這張草稿' : '已復原這次變更'}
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
