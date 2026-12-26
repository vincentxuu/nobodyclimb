/**
 * 岩場日出日落卡片（對應 web 的 components/crag/sun-times-card.tsx）
 */
import { BORDER_RADIUS, FONT_SIZE, SEMANTIC_COLORS, SPACING } from '@nobodyclimb/constants'
import { getSunTimes, taipeiDateString } from '@nobodyclimb/utils'
import { Moon, Sunrise, Sunset } from 'lucide-react-native'
import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from '@/components/ui'
import { formatTaipeiTime } from './taipei-time'

interface SunTimesCardProps {
  latitude: number
  longitude: number
}

export function SunTimesCard({ latitude, longitude }: SunTimesCardProps) {
  const times = useMemo(
    () => getSunTimes(taipeiDateString(), latitude, longitude),
    [latitude, longitude]
  )

  const items = [
    {
      key: 'sunrise',
      icon: Sunrise,
      label: '日出',
      time: times.sunrise,
      color: SEMANTIC_COLORS.accentHover,
    },
    {
      key: 'sunset',
      icon: Sunset,
      label: '日落',
      time: times.sunset,
      color: SEMANTIC_COLORS.warning,
    },
    { key: 'dusk', icon: Moon, label: '天黑', time: times.civilDusk, color: SEMANTIC_COLORS.info },
  ]

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>日出日落</Text>
        <Text style={styles.note}>台灣時間</Text>
      </View>
      <View style={styles.row}>
        {items.map(({ key, icon: Icon, label, time, color }) => (
          <View key={key} style={styles.item}>
            <Icon size={20} color={color} />
            <Text style={styles.label}>{label}</Text>
            <Text style={styles.time}>{formatTaipeiTime(time)}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.note}>天黑：太陽落到地平線下 6°，之後沒有頭燈就看不清楚路</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderWidth: 1,
    borderColor: SEMANTIC_COLORS.border,
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING[4],
    gap: SPACING[3],
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  title: {
    fontSize: FONT_SIZE.base,
    fontWeight: '600',
    color: SEMANTIC_COLORS.textMain,
  },
  row: {
    flexDirection: 'row',
    gap: SPACING[2],
  },
  item: {
    flex: 1,
    alignItems: 'center',
    gap: SPACING[1],
    paddingVertical: SPACING[2],
    backgroundColor: SEMANTIC_COLORS.pageBg,
    borderRadius: BORDER_RADIUS.md,
  },
  label: {
    fontSize: FONT_SIZE.xs,
    color: SEMANTIC_COLORS.textSubtle,
  },
  time: {
    fontSize: FONT_SIZE.lg,
    fontWeight: '600',
    color: SEMANTIC_COLORS.textMain,
    fontVariant: ['tabular-nums'],
  },
  note: {
    fontSize: FONT_SIZE.xs,
    color: SEMANTIC_COLORS.textMuted,
  },
})
