/** 目標變更預覽。確認與放棄沿用外層草稿卡片的操作。 */
import { SEMANTIC_COLORS, SPACING, WB_COLORS } from '@nobodyclimb/constants'
import type { GoalPreview } from '@nobodyclimb/types'
import { useColorScheme, View } from 'react-native'
import { Text } from '@/components/ui'

export function PreviewDiffCard({
  preview,
  currentValue,
}: {
  preview: GoalPreview
  currentValue?: string
}) {
  const isDark = useColorScheme() === 'dark'
  const color = isDark ? WB_COLORS[0] : SEMANTIC_COLORS.textMain
  const muted = isDark ? WB_COLORS[30] : SEMANTIC_COLORS.textSubtle
  const [row] = preview.rows
  const progress = row.key === 'current_value'
  const before = progress ? (row.from ?? '尚未設定') : '進行中'
  const after = progress ? (currentValue ?? row.to).trim() || '待填寫' : '已達成'

  return (
    <View style={{ gap: SPACING.xs }}>
      <Text variant="small" style={{ color }}>
        目前{progress ? '進度' : '狀態'}：{before}
      </Text>
      <Text variant="small" fontWeight="600" style={{ color }}>
        確認後：{after}
      </Text>
      <Text variant="caption" style={{ color: muted }}>
        只有目標仍在進行中且未被修改，才能套用變更。
      </Text>
    </View>
  )
}
