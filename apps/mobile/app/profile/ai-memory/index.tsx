import {
  BORDER_RADIUS,
  FONT_SIZE,
  SEMANTIC_COLORS,
  SPACING,
  WB_COLORS,
} from '@nobodyclimb/constants'
import type { UserMemory } from '@nobodyclimb/types'
import { useQueryClient } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import { useRouter } from 'expo-router'
import { Brain, ChevronLeft, Trash2 } from 'lucide-react-native'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Button, ConfirmDialog, Input, Text } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import {
  memoryOwner,
  useAiMemory,
  useAiMemorySource,
  useDeleteAiMemory,
  useUpdateAiMemory,
} from '@/lib/hooks/useAiMemory'
import { useAuthStore } from '@/store/authStore'

const KEY_LABELS: Record<string, string> = {
  body_dimensions: '身高與臂展',
  preferred_transport: '交通偏好',
  dietary_preference: '飲食偏好',
  usual_session_type: '常見攀登類型',
  climbing_level: '攀岩程度',
  preferred_region: '偏好地區',
  preferred_style: '偏好類型',
  preferred_crag: '偏好岩場',
  goals: '攀岩目標',
}

const TYPE_CONFIG: Record<UserMemory['memory_type'], { label: string; color: string }> = {
  preference: { label: '偏好', color: SEMANTIC_COLORS.info },
  behavior: { label: '行為', color: SEMANTIC_COLORS.warning },
  fact: { label: '事實', color: SEMANTIC_COLORS.success },
}

function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const hours = Math.floor(diff / 3600000)
  if (hours < 1) return '剛剛'
  if (hours < 24) return `${hours} 小時前`
  return `${Math.floor(hours / 24)} 天前`
}

function deniedAccess(error: unknown) {
  const status = (error as AxiosError | null)?.response?.status
  return status === 401 || status === 403
}
type SourceProps = { memory: UserMemory; onDenied: () => void }
function SourceMessage({ memory, onDenied }: SourceProps) {
  const { data, error, isFetching } = useAiMemorySource(memory)
  useEffect(() => {
    if (deniedAccess(error)) onDenied()
  }, [error, onDenied])
  if (error) {
    const status = error.response?.status
    const message =
      status === 404
        ? '已找不到這則來源訊息'
        : status === 409
          ? '記憶已變更，請查看最新內容'
          : '無法載入來源訊息，請稍後再試'
    return (
      <Text style={styles.content} accessibilityLiveRegion="polite">
        {message}
      </Text>
    )
  }
  if (isFetching || !data) return <ActivityIndicator accessibilityLabel="載入來源訊息" />
  return (
    <Text style={styles.content} selectable>
      {data.content}
    </Text>
  )
}

function MemorySource({ memory, onDenied }: SourceProps) {
  const [open, setOpen] = useState(false)
  return (
    <View style={styles.source}>
      <Button
        size="sm"
        variant="ghost"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        {open ? '收起來源訊息' : '查看來源訊息'}
      </Button>
      {open && <SourceMessage memory={memory} onDenied={onDenied} />}
    </View>
  )
}

const ListSeparator = () => <View style={{ height: SPACING.sm }} />

/**
 * 對應 Web /profile/ai-memory。切換帳號時一併卸載表單與刪除確認框。
 */
export default function AiMemoryScreen() {
  const owner = useAuthStore(memoryOwner)
  const router = useRouter()
  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <ChevronLeft size={24} color={WB_COLORS[70]} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>AI 記憶</Text>
          <Text style={styles.subtitle}>管理 AI 從對話中學到的攀岩偏好</Text>
        </View>
        <View style={{ width: 40 }} />
      </View>

      <AccountMemory key={owner} owner={owner} />
    </SafeAreaView>
  )
}

function AccountMemory({ owner }: { owner?: string }) {
  const client = useQueryClient()
  const [denied, setDenied] = useState(false)
  const revoke = useCallback(() => setDenied(true), [])
  useEffect(() => {
    if (!denied || !owner) return
    client.removeQueries({ queryKey: ['ai-memory', owner] })
    client.removeQueries({ queryKey: ['ai-memory-source', owner] })
  }, [client, owner, denied])
  if (!denied) return <MemoryList owner={owner} onDenied={revoke} />
  return (
    <View style={styles.center}>
      <Text accessibilityRole="alert" style={styles.emptyText}>
        載入失敗，請稍後再試
      </Text>
      <Button onPress={() => setDenied(false)} style={styles.retryButton}>
        重新載入
      </Button>
    </View>
  )
}

function MemoryList({ owner, onDenied }: { owner?: string; onDenied: () => void }) {
  const { data: memories, isLoading, isError, error, refetch, isRefetching } = useAiMemory()
  useEffect(() => {
    if (deniedAccess(error)) onDenied()
  }, [error, onDenied])
  const deleteMemory = useDeleteAiMemory()
  const updateMemory = useUpdateAiMemory()
  const [deleting, setDeleting] = useState<UserMemory | null>(null)
  const [draft, setEditing] = useState<UserMemory | null>(null)
  const [content, setContent] = useState('')
  const toast = useToast()
  const editing = memories?.some((item) => item.id === draft?.id && item.editable) ? draft : null
  const busy = deleteMemory.isPending || updateMemory.isPending

  function closeForm() {
    setDeleting(null)
    setEditing(null)
    setContent('')
  }

  function handleError(error: AxiosError) {
    if (memoryOwner(useAuthStore.getState()) !== owner) return
    if (deniedAccess(error)) return onDenied()
    const status = error.response?.status
    if (status === 409 || status === 404) {
      closeForm()
      toast.show({ message: '記憶已變更或刪除，請查看最新內容後再試', variant: 'error' })
      return
    }
    const message =
      status === 400
        ? '請確認內容符合這項攀岩偏好，且不含敏感資訊'
        : deleting
          ? '刪除失敗，請稍後再試'
          : '修正失敗，請稍後再試'
    toast.show({ message, variant: 'error' })
  }

  function handleSuccess() {
    if (memoryOwner(useAuthStore.getState()) !== owner) return
    closeForm()
    toast.show({ message: deleting ? '記憶已刪除' : '記憶已修正', variant: 'success' })
  }

  function handleDelete() {
    if (!deleting || busy) return
    deleteMemory.mutate({ memory: deleting }, { onSuccess: handleSuccess, onError: handleError })
  }

  function handleSave() {
    if (!editing || busy || !content.trim() || content.trim().length > 100) return
    updateMemory.mutate(
      { memory: editing, content: content.trim() },
      { onSuccess: handleSuccess, onError: handleError }
    )
  }

  const renderItem = ({ item }: { item: UserMemory }) => {
    const typeConfig = TYPE_CONFIG[item.memory_type]
    const label = KEY_LABELS[item.memory_key] ?? item.memory_key
    const active = editing?.id === item.id
    return (
      <View style={styles.item}>
        <View style={styles.itemHeader}>
          <Text style={styles.keyLabel}>{label}</Text>
          <View style={[styles.typeBadge, { backgroundColor: typeConfig.color + '20' }]}>
            <Text style={[styles.typeLabel, { color: typeConfig.color }]}>{typeConfig.label}</Text>
          </View>
        </View>
        {active ? (
          <>
            <Input
              accessibilityLabel={`修正${label}`}
              autoFocus
              value={content}
              maxLength={100}
              onChangeText={setContent}
              disabled={busy}
            />
            <Text style={styles.time}>限 1 至 100 字。修正後，AI 不會自動覆寫這筆記憶。</Text>
            <View style={styles.actions}>
              <Button size="sm" variant="ghost" disabled={busy} onPress={closeForm}>
                取消
              </Button>
              <Button
                size="sm"
                loading={updateMemory.isPending}
                disabled={busy || !content.trim() || content.trim().length > 100}
                onPress={handleSave}
              >
                儲存修正
              </Button>
            </View>
          </>
        ) : (
          <>
            <Text style={styles.content}>{item.content}</Text>
            {item.source_message_id && item.user_id === owner && (
              <MemorySource
                key={JSON.stringify([item.id, item.revision, item.source_message_id])}
                memory={item}
                onDenied={onDenied}
              />
            )}
            <View style={styles.itemFooter}>
              <Text style={styles.time}>
                {item.source === 'manual' ? '手動修正 · ' : ''}
                {relativeTime(item.updated_at)}
              </Text>
              <View style={styles.actions}>
                {item.editable && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!editing || busy}
                    onPress={() => {
                      setEditing(item)
                      setContent(item.content)
                    }}
                  >
                    修正
                  </Button>
                )}
                <Pressable
                  testID="delete-btn"
                  accessibilityRole="button"
                  accessibilityLabel={`刪除${label}`}
                  disabled={!!editing || busy}
                  onPress={() => setDeleting(item)}
                  style={styles.deleteBtn}
                >
                  <Trash2 size={16} color={SEMANTIC_COLORS.error} />
                </Pressable>
              </View>
            </View>
          </>
        )}
      </View>
    )
  }

  const renderContent = () => {
    if (!owner) {
      return (
        <View style={styles.center}>
          <Text style={styles.emptyText}>登入後即可管理 AI 記憶</Text>
        </View>
      )
    }
    if (isLoading) {
      return (
        <View style={styles.center} testID="loading-spinner">
          <ActivityIndicator color={SEMANTIC_COLORS.success} />
        </View>
      )
    }
    if (isError) {
      return (
        <View style={styles.center}>
          <Brain size={48} color={WB_COLORS[30]} />
          <Text style={styles.emptyText}>載入失敗，請稍後再試</Text>
          <Button onPress={() => refetch()} loading={isRefetching} style={styles.retryButton}>
            重新載入
          </Button>
        </View>
      )
    }
    if (memories && memories.length > 0) {
      return (
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={memories}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={ListSeparator}
        />
      )
    }
    return (
      <View style={styles.center}>
        <Brain size={48} color={WB_COLORS[30]} />
        <Text style={styles.emptyText}>AI 會在你提問後自動學習你的偏好，目前尚無記憶</Text>
      </View>
    )
  }

  return (
    <>
      {renderContent()}

      <ConfirmDialog
        open={!!deleting}
        title="確定刪除此記憶？"
        message="刪除後 AI 將不再記得此資訊。"
        confirmLabel="刪除"
        cancelLabel="取消"
        loading={deleteMemory.isPending}
        destructive
        onConfirm={handleDelete}
        onCancel={closeForm}
      />
    </>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SEMANTIC_COLORS.pageBg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: SEMANTIC_COLORS.border,
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  titleBlock: { flex: 1, alignItems: 'center', gap: SPACING[0.5] },
  title: {
    textAlign: 'center',
    fontSize: FONT_SIZE.lg,
    fontWeight: '600',
    color: SEMANTIC_COLORS.textMain,
  },
  subtitle: { textAlign: 'center', fontSize: FONT_SIZE.xs, color: SEMANTIC_COLORS.textMuted },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    padding: SPACING.xl,
  },
  list: { padding: SPACING.md },
  item: {
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  itemHeader: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  keyLabel: {
    fontSize: FONT_SIZE.base,
    fontWeight: '600',
    flex: 1,
    color: SEMANTIC_COLORS.textMain,
  },
  typeBadge: {
    paddingHorizontal: SPACING.xs,
    paddingVertical: SPACING[0.5],
    borderRadius: BORDER_RADIUS.sm,
  },
  typeLabel: { fontSize: FONT_SIZE.xs, fontWeight: '500' },
  content: { fontSize: FONT_SIZE.sm, color: SEMANTIC_COLORS.textSubtle, lineHeight: 22 },
  source: { alignItems: 'flex-start', gap: SPACING.xs },
  itemFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  time: { fontSize: FONT_SIZE.xs, color: SEMANTIC_COLORS.textMuted },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: SPACING.xs,
  },
  deleteBtn: { padding: SPACING[3] },
  emptyText: {
    fontSize: FONT_SIZE.base,
    color: SEMANTIC_COLORS.textSubtle,
    textAlign: 'center',
    lineHeight: 24,
  },
  retryButton: { marginTop: SPACING.xs },
})
