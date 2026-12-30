import { SEMANTIC_COLORS } from '@nobodyclimb/constants'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useRouter } from 'expo-router'
import { Alert, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CreateAscentFlow } from '@/components/ascent/CreateAscentFlow'
import { ascentOwner } from '@/lib/hooks/useAscents'
import { useAuthStore } from '@/store/authStore'

const getRecommendationCountKey = (owner: string) => {
  const today = new Date().toISOString().slice(0, 10)
  return `daily_recommendation_count:${owner}:${today}`
}

export default function CreateAscentPage() {
  const router = useRouter()
  const owner = useAuthStore(ascentOwner)
  if (!owner) return null
  const current = () => ascentOwner(useAuthStore.getState()) === owner

  const handleSuccess = async () => {
    const countKey = getRecommendationCountKey(owner)
    let showRecommendation = false
    try {
      const storedCount = await AsyncStorage.getItem(countKey)
      if (!current()) return
      const count = Number(storedCount ?? '0')
      if (Number.isInteger(count) && count >= 0 && count < 3) {
        await AsyncStorage.setItem(countKey, String(count + 1))
        showRecommendation = true
      }
    } catch {
      // 攀登紀錄已儲存。無法確認推薦次數時，僅提示新增成功。
    }
    if (!current()) return

    if (showRecommendation) {
      Alert.alert('新增成功', '攀登記錄已新增。要看看 AI 推薦的下一條路線嗎？', [
        { text: '稍後再說', style: 'cancel', onPress: () => current() && router.back() },
        {
          text: '查看推薦',
          onPress: () => current() && router.replace('/profile/recommendations' as any),
        },
      ])
      return
    }

    Alert.alert('新增成功', '攀登記錄已新增', [
      { text: '確定', onPress: () => current() && router.back() },
    ])
  }

  return (
    <SafeAreaView style={styles.container}>
      <CreateAscentFlow key={owner} onSuccess={handleSuccess} onCancel={() => router.back()} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SEMANTIC_COLORS.pageBg },
})
