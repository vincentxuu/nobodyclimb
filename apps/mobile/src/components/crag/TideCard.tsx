/**
 * 岩場潮汐預報卡片（對應 web 的 components/crag/tide-card.tsx）
 * 沒有設定潮汐預報點的岩場（內陸岩場）、載入中或失敗時都不顯示
 */
import { BORDER_RADIUS, FONT_SIZE, SEMANTIC_COLORS, SPACING } from '@nobodyclimb/constants'
import type { TideDay } from '@nobodyclimb/types'
import { ArrowDown, ArrowUp, Waves } from 'lucide-react-native'
import { StyleSheet, View } from 'react-native'
import { Text } from '@/components/ui'
import { useCragTides } from '@/lib/hooks/useCrags'
import { formatTaipeiDate } from './taipei-time'

interface TideCardProps {
  cragId: string
}

const TIDE_RANGE_LABELS: Record<NonNullable<TideDay['tideRange']>, string> = {
  large: '大潮',
  medium: '中潮',
  small: '小潮',
}

export function TideCard({ cragId }: TideCardProps) {
  const { data } = useCragTides(cragId)
  if (!data || data.days.length === 0) return null

  const distanceKm = data.distanceMeters != null ? (data.distanceMeters / 1000).toFixed(1) : null

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Waves size={18} color={SEMANTIC_COLORS.info} />
          <Text style={styles.title}>潮汐預報</Text>
        </View>
        <Text style={styles.note}>台灣時間</Text>
      </View>

      {data.days.map((day) => (
        <View key={day.date} style={styles.day}>
          <View style={styles.dayHeader}>
            <Text style={styles.dayLabel}>{formatTaipeiDate(day.date)}</Text>
            {day.tideRange ? (
              <Text style={styles.badge}>{TIDE_RANGE_LABELS[day.tideRange]}</Text>
            ) : null}
          </View>
          <View style={styles.events}>
            {day.events.map((event) => (
              <View key={event.time} style={styles.event}>
                {event.type === 'high' ? (
                  <ArrowUp size={14} color={SEMANTIC_COLORS.info} />
                ) : (
                  <ArrowDown size={14} color={SEMANTIC_COLORS.warning} />
                )}
                <Text style={styles.eventType}>{event.type === 'high' ? '滿潮' : '乾潮'}</Text>
                {/* time 是帶 +08:00 的 ISO 字串，直接取 HH:mm 即為台灣時間 */}
                <Text style={styles.eventTime}>{event.time.slice(11, 16)}</Text>
                {event.heightCm != null ? (
                  <Text style={styles.note}>{event.heightCm} 公分</Text>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ))}

      <Text style={styles.note}>
        這是天文潮預報，實際潮位會受風浪、氣壓、颱風影響；接近路線沿海的岩區，請以現場狀況為準。
      </Text>
      {distanceKm ? (
        <Text style={styles.source}>
          資料來源：中央氣象署，預報點「{data.locationName}」，距岩場約 {distanceKm} 公里
        </Text>
      ) : null}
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING[1],
  },
  title: {
    fontSize: FONT_SIZE.base,
    fontWeight: '600',
    color: SEMANTIC_COLORS.textMain,
  },
  day: {
    backgroundColor: SEMANTIC_COLORS.pageBg,
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING[3],
    gap: SPACING[2],
  },
  dayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dayLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: '600',
    color: SEMANTIC_COLORS.textMain,
  },
  badge: {
    fontSize: FONT_SIZE.xs,
    color: SEMANTIC_COLORS.textSubtle,
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderRadius: BORDER_RADIUS.full,
    paddingHorizontal: SPACING[2],
    paddingVertical: 2,
    overflow: 'hidden',
  },
  events: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: SPACING[4],
    rowGap: SPACING[1],
  },
  event: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING[1],
  },
  eventType: {
    fontSize: FONT_SIZE.sm,
    color: SEMANTIC_COLORS.textSubtle,
  },
  eventTime: {
    fontSize: FONT_SIZE.sm,
    fontWeight: '600',
    color: SEMANTIC_COLORS.textMain,
    fontVariant: ['tabular-nums'],
  },
  note: {
    fontSize: FONT_SIZE.xs,
    color: SEMANTIC_COLORS.textMuted,
  },
  source: {
    fontSize: FONT_SIZE.xs,
    color: SEMANTIC_COLORS.textDisabled,
  },
})
