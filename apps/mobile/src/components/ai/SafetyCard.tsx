import { BORDER_RADIUS, SEMANTIC_COLORS, SPACING, WB_COLORS } from '@nobodyclimb/constants'
import { parseSafetyNotice, type SafetyNotice } from '@nobodyclimb/types'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, useColorScheme, View } from 'react-native'
import { Text } from '@/components/ui'

const titles = { emergency: '緊急協助', see_doctor: '請尋求醫療協助', info: '安全提醒' }

export function SafetyCard({ notice }: { notice: SafetyNotice }) {
  const dark = useColorScheme() === 'dark'
  const [failed, setFailed] = useState(false)
  // 模組頁面也可使用，連結一律經過共用白名單。
  const safe = parseSafetyNotice(notice)
  const text = { color: dark ? WB_COLORS[0] : SEMANTIC_COLORS.textMain }
  const urgent = notice.level === 'emergency'
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: dark ? WB_COLORS[100] : SEMANTIC_COLORS.cardBg,
          borderColor: urgent ? SEMANTIC_COLORS.borderError : SEMANTIC_COLORS.borderSubtle,
        },
      ]}
    >
      <Text variant="bodyBold" accessibilityRole="header" style={text}>
        {titles[notice.level]}
      </Text>
      <Text
        variant="body"
        accessibilityRole={urgent ? 'alert' : undefined}
        accessibilityLiveRegion={urgent ? 'assertive' : 'polite'}
        style={text}
      >
        {notice.message}
      </Text>
      {safe?.links.map(({ label, href }) => (
        <Pressable
          accessibilityRole="link"
          key={href}
          onPress={async () => {
            setFailed(false)
            try {
              await Linking.openURL(href)
            } catch {
              setFailed(true)
            }
          }}
          style={styles.action}
        >
          <Text variant="bodyBold" style={[text, styles.link]}>
            {label}
          </Text>
        </Pressable>
      ))}
      {failed && (
        <Text variant="caption" accessibilityRole="alert" style={text}>
          此裝置無法開啟連結，請改用其他方式聯絡。
        </Text>
      )}
    </View>
  )
}
const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: BORDER_RADIUS.lg, padding: SPACING[4], gap: SPACING[2] },
  action: { minHeight: SPACING[12], justifyContent: 'center', alignItems: 'flex-start' },
  link: { textDecorationLine: 'underline' },
})
