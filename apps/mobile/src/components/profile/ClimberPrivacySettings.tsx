import { SPACING } from '@nobodyclimb/constants'
import type { ClimberPrivacyChange } from '@nobodyclimb/schemas'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Text } from '@/components/ui/Text'
import { useClimberPrivacy } from '@/lib/hooks/useClimberPrivacy'

const ageBands = { unknown: '不提供', under_18: '未滿 18 歲', adult: '已滿 18 歲' } as const
const visibility = { default: '依預設', private: '私密', public: '公開' } as const

export function ClimberPrivacySettings({ userId }: { userId: string }) {
  const { privacy, save } = useClimberPrivacy(userId)
  const [draft, setDraft] = useState<ClimberPrivacyChange | null>(null)
  if (privacy.isError)
    return (
      <Button variant="outline" onPress={() => privacy.refetch()}>
        重新載入攀登隱私設定
      </Button>
    )
  if (!privacy.data) return <Text variant="caption">正在載入攀登隱私設定…</Text>
  const saved = privacy.data
  const values = draft?.revision === saved.revision ? draft : saved
  const busy = save.isPending || privacy.isFetching
  const changed =
    values.age_band !== saved.age_band || values.ascent_visibility !== saved.ascent_visibility
  const conflict =
    (save.error as { response?: { status?: number } } | null)?.response?.status === 409
  function choose(
    age: ClimberPrivacyChange['age_band'],
    scope: ClimberPrivacyChange['ascent_visibility']
  ) {
    save.reset()
    setDraft({
      age_band: age,
      ascent_visibility: age !== 'adult' && scope === 'public' ? 'private' : scope,
      revision: saved.revision,
    })
  }
  return (
    <View style={styles.section}>
      <Text fontWeight="600">年齡段（選填）</Text>
      <Text variant="caption" color="textSubtle">
        年齡段不公開。未滿 18 歲的新增攀登紀錄預設為私密。
      </Text>
      <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel="年齡段">
        {(Object.keys(ageBands) as (keyof typeof ageBands)[]).map((age) => (
          <Button
            key={age}
            accessibilityRole="radio"
            accessibilityState={{ checked: values.age_band === age }}
            variant={values.age_band === age ? 'primary' : 'outline'}
            disabled={busy}
            onPress={() => choose(age, values.ascent_visibility)}
          >
            {ageBands[age]}
          </Button>
        ))}
      </View>
      <Text fontWeight="600">新增攀登紀錄的公開範圍</Text>
      <Text variant="caption" color="textSubtle">
        目前設定為{saved.default_is_public ? '公開' : '私密'}。變更不影響既有紀錄。
      </Text>
      <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel="公開範圍">
        {(Object.keys(visibility) as (keyof typeof visibility)[])
          .filter((scope) => scope !== 'public' || values.age_band === 'adult')
          .map((scope) => (
            <Button
              key={scope}
              accessibilityRole="radio"
              accessibilityState={{ checked: values.ascent_visibility === scope }}
              variant={values.ascent_visibility === scope ? 'primary' : 'outline'}
              disabled={busy}
              onPress={() => choose(values.age_band, scope)}
            >
              {visibility[scope]}
            </Button>
          ))}
      </View>
      {save.isError && (
        <Text color="error" accessibilityRole="alert">
          {conflict
            ? '其他裝置已變更設定，請核對更新後的內容。'
            : '無法確認儲存結果，請先核對目前設定。'}
        </Text>
      )}
      {save.isSuccess && (
        <Text color="success" accessibilityLiveRegion="polite">
          攀登隱私設定已儲存。
        </Text>
      )}
      <Button
        loading={save.isPending}
        disabled={busy || !changed}
        onPress={() => {
          if (draft && changed) save.mutate(draft)
        }}
      >
        儲存攀登隱私設定
      </Button>
    </View>
  )
}
const styles = StyleSheet.create({
  section: { gap: SPACING.sm, paddingVertical: SPACING.md },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
})
