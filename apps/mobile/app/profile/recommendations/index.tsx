import { SEMANTIC_COLORS, SPACING, WB_COLORS } from '@nobodyclimb/constants'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { ChevronLeft, RefreshCw, Sparkles } from 'lucide-react-native'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { RecommendationCard } from '@/components/ai'
import { Button, Text } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { draftOwner, goalAccessDenied } from '@/lib/hooks/usePendingGoalDrafts'
import {
  type Recommendation,
  useRecommendations,
  useTriggerRecommendation,
} from '@/lib/hooks/useRecommendations'
import { useAuthStore } from '@/store/authStore'

function isQuotaExceededError(error: unknown): boolean {
  return (
    (error as { response?: { data?: { error?: string } } })?.response?.data?.error ===
    'quota_exceeded'
  )
}

const ItemSeparator = () => <View style={styles.separator} />

const MAX_POLL_ATTEMPTS = 3
const POLL_INTERVAL_MS = 2000
const PAGE_SIZE = 10

export default function RecommendationsScreen() {
  const owner = useAuthStore(draftOwner)
  return owner ? <AccountRecommendations key={owner} owner={owner} /> : null
}

function LoadFailure({ retry }: { retry: () => void }) {
  return (
    <View style={styles.center}>
      <Sparkles size={48} color={WB_COLORS[30]} />
      <Text accessibilityRole="alert" style={styles.emptyText}>
        載入推薦失敗，請稍後再試
      </Text>
      <Button onPress={retry} style={styles.triggerBtn}>
        重新載入
      </Button>
    </View>
  )
}

function AccountRecommendations({ owner }: { owner: string }) {
  const router = useRouter()
  const [denied, setDenied] = useState(false)
  const client = useQueryClient()
  useEffect(() => {
    if (denied) client.removeQueries({ queryKey: ['recommendations', owner] })
  }, [client, denied, owner])
  if (!denied) return <RecommendationList owner={owner} deny={setDenied} />
  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.backBtn}>
        <ChevronLeft size={24} color={WB_COLORS[70]} />
      </Pressable>
      <LoadFailure retry={() => setDenied(false)} />
    </SafeAreaView>
  )
}

function RecommendationList({ owner, deny }: { owner: string; deny: (denied: boolean) => void }) {
  const router = useRouter()
  const toast = useToast()
  const { data, isLoading, isError, error, refetch, isFetching, hasNextPage, fetchNextPage } =
    useRecommendations(owner, PAGE_SIZE)
  const triggerRecommendation = useTriggerRecommendation(owner)
  const rows = data?.items ?? []
  // 清單重讀逾時時仍保留本次生成的結果，收到同一筆後只顯示一次。
  const generated = triggerRecommendation.data
  const allItems =
    generated && !rows.some((item) => item.id === generated.id) ? [generated, ...rows] : rows
  const [pollAttempts, setPollAttempts] = useState(0)
  const isPolling =
    !isLoading &&
    !isError &&
    data !== undefined &&
    allItems.length === 0 &&
    pollAttempts < MAX_POLL_ATTEMPTS
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const current = useCallback(
    () => mounted.current && draftOwner(useAuthStore.getState()) === owner,
    [owner]
  )

  useEffect(() => {
    if (goalAccessDenied(error)) deny(true)
  }, [deny, error])

  // 讀取完成再排下一次，離開或換帳號時不重啟輪詢。
  useEffect(() => {
    if (!isPolling || isFetching || triggerRecommendation.isPending) return
    const timer = setTimeout(() => {
      if (!current()) return
      setPollAttempts((count) => count + 1)
      void refetch()
    }, POLL_INTERVAL_MS)
    return () => clearTimeout(timer)
  }, [current, isPolling, isFetching, refetch, triggerRecommendation.isPending, pollAttempts])

  const handleTrigger = async () => {
    if (!current() || triggerRecommendation.isPending) return
    try {
      await triggerRecommendation.mutateAsync()
    } catch (error) {
      if (!current()) return
      if (goalAccessDenied(error)) return deny(true)
      toast.show({
        message: isQuotaExceededError(error)
          ? '今日 AI 配額已用完，明日重置'
          : '推薦生成失敗，請稍後再試',
        variant: 'error',
      })
    }
  }

  const handleLoadMore = () => {
    if (current() && hasNextPage && !isFetching) void fetchNextPage({ cancelRefetch: false })
  }

  const renderItem = useCallback(
    ({ item, index }: { item: Recommendation; index: number }) => (
      <RecommendationCard recommendation={item} defaultExpanded={index === 0} />
    ),
    []
  )

  const showLoading = isLoading && allItems.length === 0
  if (goalAccessDenied(error)) return null
  const showPolling = isPolling
  const showError = isError && allItems.length === 0
  const showEmpty = !isLoading && !isPolling && allItems.length === 0
  const showList = !showLoading && !showPolling && allItems.length > 0

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <ChevronLeft size={24} color={WB_COLORS[70]} />
        </Pressable>
        <Text style={styles.title}>路線推薦</Text>
        <Pressable
          onPress={handleTrigger}
          disabled={triggerRecommendation.isPending}
          style={({ pressed }) => [
            styles.refreshBtn,
            pressed && styles.refreshBtnPressed,
            triggerRecommendation.isPending && styles.refreshBtnDisabled,
          ]}
          accessibilityRole="button"
          accessibilityLabel="重新推薦"
        >
          <RefreshCw size={18} color={WB_COLORS[70]} />
        </Pressable>
      </View>

      {showLoading ? (
        <View style={styles.center} testID="loading-spinner">
          <ActivityIndicator color={SEMANTIC_COLORS.accent} />
        </View>
      ) : showError ? (
        <LoadFailure
          retry={() => {
            if (current()) void refetch()
          }}
        />
      ) : showPolling ? (
        <View style={styles.center}>
          <ActivityIndicator color={SEMANTIC_COLORS.accent} />
          <Text style={styles.pollingText}>推薦生成中...</Text>
        </View>
      ) : showEmpty ? (
        <View style={styles.center}>
          <Sparkles size={48} color={WB_COLORS[30]} />
          <Text style={styles.emptyText}>完成第一筆完攀後，AI 將為你推薦下一條路線</Text>
          <Button
            onPress={handleTrigger}
            loading={triggerRecommendation.isPending}
            style={styles.triggerBtn}
          >
            立即推薦
          </Button>
        </View>
      ) : showList ? (
        <FlatList
          data={allItems}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={ItemSeparator}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.3}
          ListFooterComponent={
            hasNextPage && isFetching ? (
              <View style={styles.loadMoreContainer}>
                <ActivityIndicator color={SEMANTIC_COLORS.accent} />
              </View>
            ) : null
          }
        />
      ) : null}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING[4],
    paddingVertical: SPACING[3],
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  refreshBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  refreshBtnPressed: { opacity: 0.65 },
  refreshBtnDisabled: { opacity: 0.45 },
  title: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '600' },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING[3],
    padding: SPACING[6],
  },
  pollingText: { fontSize: 14, color: WB_COLORS[50] },
  emptyText: {
    fontSize: 15,
    color: SEMANTIC_COLORS.textSubtle,
    textAlign: 'center',
    lineHeight: 24,
  },
  triggerBtn: { marginTop: SPACING[2] },
  list: { padding: SPACING[4] },
  separator: { height: SPACING[3] },
  loadMoreContainer: { padding: SPACING[4], alignItems: 'center' },
})
