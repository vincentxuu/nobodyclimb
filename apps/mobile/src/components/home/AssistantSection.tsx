/** 首頁攀岩助理入口，對應 Web 首頁的七個情境與受傷捷徑。 */
import {
  ASSISTANT_INJURY_SHORTCUT,
  ASSISTANT_SCENARIOS,
  BORDER_RADIUS,
  SEMANTIC_COLORS,
  SPACING,
  WB_COLORS,
} from '@nobodyclimb/constants'
import { useRouter } from 'expo-router'
import {
  ArrowUpRight,
  Backpack,
  BookOpen,
  Dumbbell,
  HeartPulse,
  Map,
  Mountain,
  NotebookPen,
  Users,
} from 'lucide-react-native'
import { Pressable, StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native'
import { Text } from '@/components/ui'
import { useAuthStore } from '@/store/authStore'

const icons = {
  climbing: NotebookPen,
  crags: Mountain,
  trips: Map,
  training: Dumbbell,
  gear: Backpack,
  learning: BookOpen,
  community: Users,
}

export function AssistantSection() {
  const router = useRouter()
  const status = useAuthStore((state) => state.status)
  const dark = useColorScheme() === 'dark'
  const { width, fontScale } = useWindowDimensions()
  const singleColumn = width / fontScale < 330
  const foreground = dark ? SEMANTIC_COLORS.buttonPrimaryText : SEMANTIC_COLORS.textMain
  const secondary = dark ? WB_COLORS[30] : SEMANTIC_COLORS.textSubtle
  const injury = ASSISTANT_INJURY_SHORTCUT
  return (
    <View style={[styles.container, dark && styles.darkContainer]}>
      <Text variant="h3" accessibilityRole="header" style={{ color: foreground }}>
        攀岩助理
      </Text>
      <View style={styles.grid}>
        {ASSISTANT_SCENARIOS.map(({ id, label, description, href }) => {
          const Icon = icons[id]
          const pending = id === 'climbing' && status === 'idle'
          const needsLogin = id === 'climbing' && status === 'signOut'
          const hint = pending
            ? '正在確認登入狀態'
            : needsLogin
              ? '登入後查看與新增攀登紀錄'
              : description
          return (
            <Pressable
              key={id}
              accessibilityRole="link"
              accessibilityLabel={label}
              accessibilityHint={hint}
              disabled={pending}
              onPress={() => router.push(needsLogin ? '/auth/login?returnTo=ascents' : href)}
              style={({ pressed }) => [
                styles.card,
                (singleColumn || id === 'climbing') && styles.fullWidth,
                dark && styles.darkCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.row}>
                <Icon size={SPACING[5]} color={foreground} />
                <ArrowUpRight size={SPACING[4]} color={secondary} />
              </View>
              <Text variant="bodyBold" style={{ color: foreground }}>
                {label}
              </Text>
              <Text variant="caption" style={{ color: secondary }}>
                {hint}
              </Text>
            </Pressable>
          )
        })}
      </View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={injury.label}
        accessibilityHint={injury.description}
        onPress={() => router.push(injury.href)}
        style={({ pressed }) => [styles.shortcut, pressed && styles.pressed]}
      >
        <HeartPulse size={SPACING[6]} color={SEMANTIC_COLORS.textMain} />
        <View style={styles.shortcutContent}>
          <Text variant="bodyBold">{injury.label}</Text>
          <Text variant="caption">{injury.description}</Text>
        </View>
        <ArrowUpRight size={SPACING[5]} color={SEMANTIC_COLORS.textMain} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: SEMANTIC_COLORS.pageBg,
    paddingHorizontal: SPACING[4],
    paddingVertical: SPACING[6],
    gap: SPACING[3],
  },
  darkContainer: { backgroundColor: SEMANTIC_COLORS.brandDark },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING[3] },
  card: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING[3],
    gap: SPACING[1],
  },
  fullWidth: { flexBasis: '100%' },
  darkCard: { backgroundColor: WB_COLORS[90] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING[1],
  },
  shortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING[3],
    gap: SPACING[3],
    backgroundColor: SEMANTIC_COLORS.accent,
    borderRadius: BORDER_RADIUS.lg,
  },
  shortcutContent: { flex: 1 },
  pressed: { opacity: 0.75 },
})
