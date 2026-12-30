import { QUIZ_QUESTIONS } from '@nobodyclimb/constants'
import { act, fireEvent, render } from '@testing-library/react-native'
import { useQuizStore } from '@/store/quizStore'
import QuizTestScreen from '../../../../app/quiz/test'

// app/quiz/test.tsx 是 Expo Router 的正式頁面，由這裡當作畫面載入。
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn() }) }))
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}))
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  ...jest.requireActual('react-native-reanimated'),
  SlideInRight: { duration: jest.fn() },
  SlideOutLeft: { duration: jest.fn() },
}))
jest.mock('@/components/ui', () => ({
  ...jest.requireActual('@/components/ui/Text'),
  ...jest.requireActual('@/components/ui/Button'),
  ...jest.requireActual('@/components/ui/IconButton'),
  ...jest.requireActual('@/components/ui/ConfirmDialog'),
  ...jest.requireActual('@/components/ui/ProgressBar'),
}))

it('顯示第一題，選擇答案後記錄並前進到下一題', () => {
  jest.useFakeTimers()
  try {
    const view = render(<QuizTestScreen />)
    expect(view.getByText(QUIZ_QUESTIONS[0].textZh)).toBeTruthy()
    fireEvent.press(view.getByText('非常同意'))
    expect(useQuizStore.getState().answers).toEqual([
      { questionId: QUIZ_QUESTIONS[0].id, value: 5 },
    ])
    act(() => jest.advanceTimersByTime(300))
    expect(view.getByText(QUIZ_QUESTIONS[1].textZh)).toBeTruthy()
  } finally {
    jest.useRealTimers()
  }
})
