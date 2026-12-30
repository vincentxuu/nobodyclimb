import { SEMANTIC_COLORS } from '@nobodyclimb/constants'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'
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
  const owner = useAuthStore(ascentOwner)
  return owner ? <AccountAscentPage key={owner} owner={owner} /> : null
}

function AccountAscentPage({ owner }: { owner: string }) {
  const router = useRouter()
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const current = () => active.current && ascentOwner(useAuthStore.getState()) === owner
  const leave = () => {
    if (!current()) return
    active.current = false
    router.back()
  }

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
        { text: '稍後再說', style: 'cancel', onPress: leave },
        {
          text: '查看推薦',
          onPress: () => current() && router.replace('/profile/recommendations' as any),
        },
      ])
      return
    }

    Alert.alert('新增成功', '攀登記錄已新增', [{ text: '確定', onPress: leave }])
  }

  return (
    <SafeAreaView style={styles.container}>
      <CreateAscentFlow onSuccess={handleSuccess} onCancel={leave} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SEMANTIC_COLORS.pageBg },
})
