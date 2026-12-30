/** 攀岩目標清單與草稿續編，對應 apps/web/src/app/[locale]/profile/goals。 */
import { BORDER_RADIUS, SEMANTIC_COLORS, SPACING } from '@nobodyclimb/constants'
import type { GoalDraftCard as Draft, PendingGoalDraft } from '@nobodyclimb/schemas'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { ChevronLeft } from 'lucide-react-native'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { GoalDraftCard } from '@/components/ai/GoalDraftCard'
import { ProtectedRoute } from '@/components/shared'
import { Button, ConfirmDialog, Text } from '@/components/ui'
import {
  draftOwner,
  goalAccessDenied,
  refreshGoalLists,
  resumePendingGoalDraft,
  usePendingGoalDrafts,
  useUserGoals,
} from '@/lib/hooks/usePendingGoalDrafts'
import { useAuthStore } from '@/store/authStore'

const actions = { create: '新增目標', progress: '記錄進度', achieve: '標記完成' }

export default function GoalDraftsScreen() {
  const owner = useAuthStore(draftOwner)
  const router = useRouter()
  return (
    <ProtectedRoute>
      <SafeAreaView style={styles.page}>
        <View style={styles.header}>
          <Button variant="ghost" leftIcon={ChevronLeft} onPress={() => router.back()}>
            返回
          </Button>
          <Text variant="h4" accessibilityRole="header" style={styles.title}>
            我的目標與草稿
          </Text>
        </View>
        {owner ? <AccountGoals key={owner} owner={owner} /> : <Text>載入中…</Text>}
      </SafeAreaView>
    </ProtectedRoute>
  )
}

// 撤權時卸載查詢、編輯欄位與票證。重試重新取得同一帳號的兩份清單。
function AccountGoals({ owner }: { owner: string }) {
  const [revoked, setRevoked] = useState(false)
  const client = useQueryClient()
  useEffect(() => {
    if (revoked) client.removeQueries({ queryKey: ['goals', owner] })
  }, [client, owner, revoked])
  const revoke = useCallback(() => setRevoked(true), [])
  if (!revoked) return <GoalLists owner={owner} onDenied={revoke} />
  return (
    <View style={styles.content}>
      <Text accessibilityRole="alert">無法查看這個帳號的目標，請重新確認登入狀態。</Text>
      <Button variant="outline" onPress={() => setRevoked(false)}>
        重新載入
      </Button>
    </View>
  )
}

function GoalLists({ owner, onDenied }: { owner: string; onDenied: () => void }) {
  const queryClient = useQueryClient()
  const list = usePendingGoalDrafts(owner)
  const goals = useUserGoals(owner)
  const [foreground, setForeground] = useState(
    AppState.currentState == null || AppState.currentState === 'active'
  )
  const [selected, setSelected] = useState<PendingGoalDraft | null>(null)
  const [cards, setCards] = useState<Draft[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const [now, setNow] = useState(Date.now)
  const rows = (list.data ?? []).filter(
    (item) => Date.parse(item.expires_at) > now && !cards.some((card) => card.id === item.id)
  )
  const deadline = rows.reduce((min, item) => Math.min(min, Date.parse(item.expires_at)), Infinity)
  useEffect(() => {
    if (!Number.isFinite(deadline)) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Math.min(deadline - Date.now(), 2147483647))
    )
    return () => clearTimeout(timer)
  }, [deadline])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    let version = 0
    const sub = AppState.addEventListener('change', (state) => {
      const current = ++version
      if (state !== 'active') {
        setForeground(false)
        setSelected(null)
        return
      }
      void refreshGoalLists(queryClient, owner, 'all').then(() => {
        if (current === version) setForeground(true)
      })
    })
    return () => {
      version++
      sub.remove()
    }
  }, [queryClient, owner])

  const denied =
    (list.isFetchedAfterMount && goalAccessDenied(list.error)) ||
    (goals.isFetchedAfterMount && goalAccessDenied(goals.error))
  useEffect(() => {
    if (denied) onDenied()
  }, [denied, onDenied])

  const current = rows.find(
    (item) => item.id === selected?.id && item.recovery_id === selected.recovery_id
  )
  async function resume(item: PendingGoalDraft) {
    if (request.current || list.isFetching) return
    setSelected(null)
    setError('')
    if (Date.parse(item.expires_at) <= Date.now()) {
      setNow(Date.now())
      setError('草稿已過期。')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      const card = await resumePendingGoalDraft(owner, item, controller.signal)
      if (!controller.signal.aborted) setCards((previous) => [card, ...previous])
    } catch (e) {
      if (controller.signal.aborted) return
      if (goalAccessDenied(e)) {
        onDenied()
        return
      }
      const status = (e as { response?: { status?: number } })?.response?.status
      setError(
        status === 410
          ? '草稿已過期。'
          : status === 409 || status === 404
            ? '草稿或目標已變更，請核對最新清單。'
            : '無法開啟草稿，請重新整理後再試。'
      )
      void refreshGoalLists(queryClient, owner, 'all')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  if (denied) return null

  return (
    <ScrollView
      style={!foreground ? styles.hidden : undefined}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text variant="bodyBold" accessibilityRole="header">
        待確認的目標草稿
      </Text>
      <Text color="textSubtle">
        續編會開啟原始提案。確認前不會變更正式目標，未確認的編輯不會儲存。
      </Text>
      {cards.map((card) => (
        <GoalDraftCard
          key={card.id}
          ownsSession={() => draftOwner(useAuthStore.getState()) === owner}
          draft={card}
          onStateChange={(id, state) => {
            if (state.status === 'denied') return onDenied()
            if (state.status === 'closed' || state.expired) {
              setCards((previous) => previous.filter((c) => c.id !== id))
              setError(state.notice ?? '草稿已過期。')
            }
          }}
        />
      ))}
      {error ? (
        <Text accessibilityRole="alert" color="error">
          {error}
        </Text>
      ) : null}
      {list.isError ? (
        <Text accessibilityRole="alert" color="error">
          無法載入草稿，請再試一次。
        </Text>
      ) : list.isPending || !list.isFetchedAfterMount ? (
        <Text>載入中…</Text>
      ) : rows.length ? (
        rows.map((item) => (
          <View key={item.id} style={styles.row}>
            <Text fontWeight="600">{item.goal_title}</Text>
            <Text color="textSubtle">
              {actions[item.action]} · {new Date(item.expires_at).toLocaleString('zh-TW')} 到期
            </Text>
            <Button
              variant="outline"
              disabled={busy || list.isFetching}
              onPress={() => setSelected(item)}
            >
              續編
            </Button>
          </View>
        ))
      ) : !cards.length ? (
        <Text>目前沒有待確認的目標草稿。</Text>
      ) : null}
      <Button
        variant="ghost"
        disabled={busy || list.isFetching}
        onPress={() => {
          setError('')
          void refreshGoalLists(queryClient, owner, 'all')
        }}
      >
        重新整理
      </Button>
      <Text variant="bodyBold" accessibilityRole="header">
        正式目標
      </Text>
      {goals.isError ? (
        <View style={styles.row}>
          <Text accessibilityRole="alert" color="error">
            無法載入攀岩目標，請再試一次。
          </Text>
          <Button
            variant="outline"
            disabled={goals.isFetching}
            onPress={() => void goals.refetch()}
          >
            重新載入目標
          </Button>
        </View>
      ) : goals.isPending || goals.isFetching || !goals.isFetchedAfterMount ? (
        <Text>載入目標中…</Text>
      ) : !goals.data.length ? (
        <Text>還沒有攀岩目標。</Text>
      ) : (
        goals.data.map((goal) => (
          <View key={goal.id} style={styles.row}>
            <Text variant="caption" color="subtle">
              {goal.status === 'active' ? '進行中' : '已達成'}
            </Text>
            <Text variant="bodyBold">{goal.title}</Text>
            <Text>目標：{goal.target}</Text>
            {goal.current_value ? <Text>目前進度：{goal.current_value}</Text> : null}
            {goal.target_date ? <Text color="subtle">目標日期：{goal.target_date}</Text> : null}
          </View>
        ))
      )}
      {current && !list.isError && foreground && (
        <ConfirmDialog
          open
          title="續編目標草稿"
          message={`開啟「${current.goal_title}」後，聊天和其他裝置上的舊卡片會失效，卡片上未確認的修改不會帶過來。原到期時間不變。`}
          confirmLabel="開啟草稿"
          onCancel={() => setSelected(null)}
          onConfirm={() => void resume(current)}
          loading={list.isFetching}
        />
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: SEMANTIC_COLORS.pageBg },
  title: { flexShrink: 1 },
  hidden: { display: 'none' },
  header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, padding: SPACING.sm },
  content: { padding: SPACING.md, gap: SPACING.md },
  row: {
    borderRadius: BORDER_RADIUS.md,
    backgroundColor: SEMANTIC_COLORS.cardBg,
    gap: SPACING.sm,
    padding: SPACING.md,
  },
})
