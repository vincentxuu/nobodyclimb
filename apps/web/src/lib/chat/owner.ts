import { useAuthStore } from '@/store/authStore'

function chatOwner(state: ReturnType<typeof useAuthStore.getState>) {
  return state.status === 'signIn' && !state.isLoading ? state.user?.id : undefined
}

export function useChatOwner() {
  return useAuthStore(chatOwner)
}

// 事件可能發生在認證資料更新與 React 重繪之間，不能只依賴 render 時的值。
export function ownsChat(owner: string | undefined) {
  return !!owner && chatOwner(useAuthStore.getState()) === owner
}
