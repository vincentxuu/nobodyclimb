'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/components/ui/use-toast'
import { storyPromptService } from '@/lib/api/services'
import { getAccessToken } from '@/lib/utils/tokenStorage'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { watchAccountChange } from './account-change'

/** 建立人物誌提示的 sessionStorage key */
const BIOGRAPHY_PROMPT_KEY = 'nobodyclimb_biography_prompt_shown'

/**
 * 認證初始化組件
 * 在應用程序啟動時檢查使用者認證狀態
 *
 * 使用 @nobodyclimb/hooks 的 hydrate 方法恢復認證狀態
 */
export function AuthInitializer() {
  const t = useTranslations('Common')
  const status = useAuthStore((state) => state.status)
  const ownerId = useAuthStore((state) => state.user?.id)
  const hydrate = useAuthStore((state) => state.hydrate)
  const story = useTranslations('BiographyEditor')
  const previousStatus = useRef(status)
  const hasHydrated = useRef(false)

  // 在組件掛載時使用 hydrate 恢復認證狀態
  useEffect(() => {
    const initAuth = async () => {
      if (hasHydrated.current) return
      hasHydrated.current = true

      // 使用 hydrate 恢復認證狀態
      await hydrate()
    }

    initAuth()
  }, [hydrate])

  useEffect(() => {
    if (status !== 'signIn' || !ownerId) return
    return watchAccountChange(
      () => useAuthStore.getState().user?.id,
      () => {
        // 只清除此頁。呼叫 signOut 會把另一頁剛登入的帳號一起登出。
        useAuthStore.setState({ user: null, status: 'signOut' })
        window.location.reload()
      }
    )
  }, [status, ownerId])

  // 重新整理與換頁後的 idle → signIn 是還原登入，不要打斷正在瀏覽的使用者。
  useEffect(() => {
    const justLoggedIn = previousStatus.current === 'signOut' && status === 'signIn'
    previousStatus.current = status
    const userId = useAuthStore.getState().user?.id
    if (!justLoggedIn || !userId || !getAccessToken()) return

    const key = `${BIOGRAPHY_PROMPT_KEY}:${userId}`
    const isCurrentUser = () => useAuthStore.getState().user?.id === userId
    const suggestStory = async () => {
      try {
        if (sessionStorage.getItem(key)) return
        const response = await storyPromptService.shouldPrompt()
        if (!isCurrentUser() || !response.success || sessionStorage.getItem(key)) return

        if (response.data?.should_prompt) {
          sessionStorage.setItem(key, 'true')
          toast({
            title: story('storyPromptBadgeText'),
            duration: 8000,
            action: (
              <ToastAction
                altText={story('storiesStartButton')}
                onClick={() => {
                  if (isCurrentUser()) useUIStore.getState().openStoryPrompt()
                }}
              >
                {story('storiesStartButton')}
              </ToastAction>
            ),
          })
        } else if (response.data?.reason === 'no_biography') {
          sessionStorage.setItem(key, 'true')
          toast({
            title: t('welcomeToastTitle'),
            description: t('welcomeToastDescription'),
          })
        }
      } catch (error) {
        if (process.env.NODE_ENV === 'development') {
          console.error('檢查故事推薦失敗:', error)
        }
      }
    }
    void suggestStory()
  }, [status, story, t])

  return null
}
