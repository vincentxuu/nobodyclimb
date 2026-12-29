/** 同意中心，對應 apps/web/src/app/[locale]/profile/consents。 */
import { SEMANTIC_COLORS, SPACING } from '@nobodyclimb/constants'
import {
  CONSENT_SCOPES,
  type ConsentRecord,
  type ConsentScope,
  type ConsentShare,
  PT_RESOURCES,
  type PtResource,
} from '@nobodyclimb/schemas'
import { useRouter } from 'expo-router'
import { ChevronLeft } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ProtectedRoute } from '@/components/shared'
import { Button, Checkbox, ConfirmDialog, Text } from '@/components/ui'
import { useConsentCenter } from '@/lib/hooks/useConsentCenter'
import { useAuthStore } from '@/store/authStore'

const scopes: Record<ConsentScope, { name: string; description: string }> = {
  health: { name: '健康資料', description: '允許儲存傷況、疼痛回報與復健紀錄。' },
  pt: {
    name: '物理治療師分享',
    description: '允許將選取的紀錄分享給指定的物理治療師。健康紀錄另需同意使用健康資料。',
  },
  location: { name: '位置回報', description: '允許向指定的留守人回報行程位置。' },
  reflection: { name: '攀岩心理紀錄', description: '允許儲存攀岩前後的自評與反思。' },
}
const resources: Record<ConsentShare['resource_type'], string> = {
  injury_summary: '就醫摘要',
  pain_log: '疼痛回報',
  rehab_log: '復健紀錄',
  ascent: '攀登紀錄',
  trip: '行程',
  reflection: '反思',
}
export default function ConsentScreen() {
  const router = useRouter()
  const id = useAuthStore((state) =>
    state.status === 'signIn' && !state.isLoading ? state.user?.id : null
  )
  const [foreground, setForeground] = useState(
    AppState.currentState === 'active' || AppState.currentState == null
  )
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setForeground(state === 'active'))
    return () => sub.remove()
  }, [])
  return (
    <ProtectedRoute>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <Button variant="ghost" leftIcon={ChevronLeft} onPress={() => router.back()}>
            返回
          </Button>
          <Text variant="h4" accessibilityRole="header">
            同意中心
          </Text>
        </View>
        {id && foreground ? <ConsentPanel key={id} userId={id} /> : <Text>載入中…</Text>}
      </SafeAreaView>
    </ProtectedRoute>
  )
}

function PtSelection({
  record,
  busy,
  onSave,
}: {
  record: ConsentRecord
  busy: boolean
  onSave: (selected: PtResource[]) => void
}) {
  const saved = record.granted ? (record.pt_resources ?? []) : []
  const [selected, setSelected] = useState<PtResource[]>(saved)
  const [pending, setPending] = useState<PtResource[] | null>(null)
  const changed = PT_RESOURCES.some((key) => saved.includes(key) !== selected.includes(key))
  const removing = saved.filter((key) => !pending?.includes(key))
  return (
    <>
      {PT_RESOURCES.map((key) => {
        const checked = selected.includes(key)
        return (
          <Pressable
            key={key}
            style={styles.option}
            accessibilityRole="checkbox"
            accessibilityLabel={resources[key]}
            accessibilityState={{ checked, disabled: busy }}
            disabled={busy}
            onPress={() =>
              setSelected((current) =>
                PT_RESOURCES.filter((item) =>
                  item === key ? !current.includes(item) : current.includes(item)
                )
              )
            }
          >
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Checkbox checked={checked} disabled={busy} />
            </View>
            <Text>{resources[key]}</Text>
          </Pressable>
        )
      })}
      {changed && (
        <Text variant="caption" color="subtle">
          分享範圍尚未儲存，目前仍依原設定分享。
        </Text>
      )}
      <Text>{record.granted ? '已同意' : '未同意'}</Text>
      <View style={styles.actions}>
        <Button variant="outline" disabled={!changed || busy} onPress={() => setPending(selected)}>
          儲存分享範圍
        </Button>
        {record.granted && (
          <Button
            variant="outline"
            disabled={busy}
            accessibilityLabel="撤回同意 · 物理治療師分享"
            onPress={() => setPending([])}
          >
            撤回同意
          </Button>
        )}
      </View>
      {pending && (
        <ConfirmDialog
          open
          title={pending.length ? '儲存物理治療師分享範圍' : '撤回同意 · 物理治療師分享'}
          message={
            pending.length
              ? '允許分享：' +
                pending.map((key) => resources[key]).join('、') +
                '。儲存後不會自動分享。' +
                (removing.length
                  ? '下列項目的分享連結會立即失效：' +
                    removing.map((key) => resources[key]).join('、') +
                    '。'
                  : '')
              : '相關分享會立即失效。再次同意也不會恢復舊連結。'
          }
          destructive={removing.length > 0}
          loading={busy}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            if (busy) return
            setPending(null)
            setSelected(saved)
            onSave(pending)
          }}
        />
      )}
    </>
  )
}

function ConsentPanel({ userId }: { userId: string }) {
  const router = useRouter()
  const { center, update } = useConsentCenter(userId)
  const [dialog, setDialog] = useState<{
    readId: number
    item: ConsentRecord | ConsentShare
  } | null>(null)
  const pending = dialog && dialog.readId === center.data?.readId ? dialog.item : null
  const setPending = (item: ConsentRecord | ConsentShare | null) =>
    setDialog(item && center.data ? { item, readId: center.data.readId } : null)
  const [now, setNow] = useState(Date.now)
  const shares = center.data?.shares.filter((item) => Date.parse(item.expires_at) > now) ?? []
  const nextExpiry = Math.min(...shares.map((item) => Date.parse(item.expires_at)))
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Math.min(nextExpiry - Date.now(), 86400000))
    )
    return () => clearTimeout(timer)
  }, [nextExpiry, now])
  const busy = update.isPending || center.isFetching
  const conflict =
    (update.error as { response?: { status?: number } } | null)?.response?.status === 409
  const selection =
    pending &&
    ('granted' in pending
      ? center.data?.consents.find(
          (item) => item.scope === pending.scope && item.revision === pending.revision
        )
      : shares.find((item) => item.id === pending.id))
  const confirm = () => {
    if (!selection || busy) return
    setPending(null)
    if ('granted' in selection) update.mutate({ record: selection })
    else if (Date.parse(selection.expires_at) > Date.now()) update.mutate({ shareId: selection.id })
    else setNow(Date.now())
  }

  if (center.isError)
    return (
      <View style={styles.content}>
        <Text accessibilityRole="alert">無法載入同意設定，請重試。</Text>
        <Button onPress={() => center.refetch()} disabled={busy}>
          重新載入
        </Button>
      </View>
    )
  if (!center.data || !center.isFetchedAfterMount)
    return (
      <View style={styles.content}>
        <Text>載入中…</Text>
      </View>
    )
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text color="subtle">
        每一項都由你決定。同意後仍需另選分享對象與內容。撤回會停止相關分享，已儲存的資料會保留。
      </Text>
      <Button variant="outline" onPress={() => router.push('/profile/ai-memory')}>
        查看或刪除 AI 記憶
      </Button>
      {process.env.EXPO_PUBLIC_ENABLE_AI_CHAT === 'true' && (
        <Text color="subtle">
          AI 記憶和對話需分開刪除。開啟攀岩助手，從最近對話選取一則，再點垃圾桶確認刪除。
        </Text>
      )}
      {update.isError ? (
        <Text accessibilityRole="alert" color="error">
          {conflict
            ? '其他裝置已更新這項設定，請核對最新狀態。'
            : update.error?.message === 'consent_offline'
              ? '目前離線，變更尚未送出。連線後請重新核對並確認。'
              : '無法確認變更結果，請先核對目前設定。'}
        </Text>
      ) : (
        <Text accessibilityLiveRegion="polite">
          {update.isPending ? '正在儲存…' : update.isSuccess ? '已更新設定。' : ''}
        </Text>
      )}
      {CONSENT_SCOPES.map((scope) => {
        const record = center.data.consents.find((item) => item.scope === scope)
        const { name, description } = scopes[scope]
        const action = record?.granted ? '撤回同意' : '同意'
        return (
          <View key={scope} style={styles.row}>
            <Text variant="bodyBold">{name}</Text>
            <Text variant="caption" color="subtle">
              {description}
            </Text>
            {scope === 'pt' && record ? (
              <PtSelection
                key={center.data.readId}
                record={record}
                busy={busy}
                onSave={(ptResources) => update.mutate({ record, ptResources })}
              />
            ) : (
              <View style={styles.actions}>
                <Text>{record?.granted ? '已同意' : '未同意'}</Text>
                <Button
                  variant="outline"
                  disabled={!record || busy}
                  accessibilityLabel={action + ' · ' + name}
                  onPress={() => record && setPending(record)}
                >
                  {action}
                </Button>
              </View>
            )}
          </View>
        )
      })}
      <Text variant="h4" accessibilityRole="header">
        正在分享
      </Text>
      {!shares.length && <Text color="subtle">目前沒有有效的分享連結。</Text>}
      {shares.map((share) => (
        <View key={share.id} style={styles.row}>
          <Text variant="bodyBold">
            {scopes[share.scope].name} · {resources[share.resource_type]}
          </Text>
          <Text variant="caption">接收帳號 {share.recipient_id}</Text>
          <Text variant="caption">
            到期時間 {new Date(share.expires_at).toLocaleString('zh-TW')}
          </Text>
          <Button
            variant="outline"
            disabled={busy}
            accessibilityLabel={
              '停止與 ' + share.recipient_id + ' 分享' + resources[share.resource_type]
            }
            onPress={() => setPending(share)}
          >
            停止分享
          </Button>
        </View>
      ))}
      {selection && (
        <ConfirmDialog
          open
          title={
            'granted' in selection
              ? (selection.granted ? '撤回同意' : '同意使用') + ' · ' + scopes[selection.scope].name
              : '停止分享'
          }
          message={
            'granted' in selection
              ? selection.granted
                ? '相關分享會立即失效。再次同意也不會恢復舊連結。'
                : scopes[selection.scope].description + '同意後不會自動分享。'
              : '確定停止與 ' +
                selection.recipient_id +
                ' 分享' +
                resources[selection.resource_type] +
                '？'
          }
          destructive={!('granted' in selection) || selection.granted}
          loading={busy}
          onCancel={() => setPending(null)}
          onConfirm={confirm}
        />
      )}
    </ScrollView>
  )
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SEMANTIC_COLORS.pageBg },
  header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, padding: SPACING.sm },
  content: { padding: SPACING.md, gap: SPACING.sm },
  row: {
    gap: SPACING.sm,
    paddingVertical: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SEMANTIC_COLORS.border,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.md,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
})
