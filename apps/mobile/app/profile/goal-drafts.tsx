/** 目標草稿續編，對應 apps/web/src/app/[locale]/profile/goals。 */
import { BORDER_RADIUS, SEMANTIC_COLORS, SPACING } from '@nobodyclimb/constants'
import type { GoalDraftCard as Draft, PendingGoalDraft } from '@nobodyclimb/schemas'
import { useRouter } from 'expo-router'
import { ChevronLeft } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { GoalDraftCard } from '@/components/ai/GoalDraftCard'
import { ProtectedRoute } from '@/components/shared'
import { Button, ConfirmDialog, Text } from '@/components/ui'
import {
  draftOwner,
  resumePendingGoalDraft,
  usePendingGoalDrafts,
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
          <Text variant="h4" accessibilityRole="header">
            待確認的目標草稿
          </Text>
        </View>
        {owner ? <PendingList key={owner} owner={owner} /> : <Text>載入中…</Text>}
      </SafeAreaView>
    </ProtectedRoute>
  )
}

function PendingList({ owner }: { owner: string }) {
  const list = usePendingGoalDrafts(owner)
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
      const status = (e as { response?: { status?: number } })?.response?.status
      setError(
        status === 410
          ? '草稿已過期。'
          : status === 409 || status === 404
            ? '草稿或目標已變更，請核對最新清單。'
            : '無法開啟草稿，請重新整理後再試。'
      )
      void list.refetch()
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text color="textSubtle">
        續編會開啟原始提案。確認前不會變更正式目標，未確認的編輯不會儲存。
      </Text>
      {cards.map((card) => (
        <GoalDraftCard
          key={card.id}
          ownsSession={() => draftOwner(useAuthStore.getState()) === owner}
          draft={card}
          onStateChange={(id, state) => {
            if (state.status === 'closed' || state.expired) {
              setCards((previous) => previous.filter((c) => c.id !== id))
              setError(state.notice ?? '草稿已過期。')
              void list.refetch()
            } else if (['confirmed', 'discarded', 'undone'].includes(state.status)) {
              void list.refetch()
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
      ) : list.isPending ? (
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
          void list.refetch()
        }}
      >
        重新整理
      </Button>
      {current && !list.isError && (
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
  header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, padding: SPACING.sm },
  content: { padding: SPACING.md, gap: SPACING.md },
  row: {
    borderRadius: BORDER_RADIUS.md,
    backgroundColor: SEMANTIC_COLORS.cardBg,
    gap: SPACING.sm,
    padding: SPACING.md,
  },
})
