import { PERSONALITY_TYPES } from '@nobodyclimb/constants'
import { render } from '@testing-library/react-native'
import LottieView from 'lottie-react-native'
import { QuizResultHero } from '../QuizResultHero'

jest.mock('@/components/ui', () => jest.requireActual('@/components/ui/Text'))
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: jest.requireActual('react-native').View,
}))
jest.mock('lottie-react-native', () => jest.fn(() => null))

it.each(PERSONALITY_TYPES)('測驗結果 $code 載入本機動畫資源並顯示人格名稱', (personalityType) => {
  jest.clearAllMocks()
  const view = render(<QuizResultHero personalityType={personalityType} />)
  expect(view.getByText(personalityType.nameZh)).toBeTruthy()
  expect(LottieView).toHaveBeenCalledTimes(1)
  expect((LottieView as unknown as jest.Mock).mock.calls[0][0].source).toMatchObject({
    v: expect.any(String),
    layers: expect.any(Array),
  })
})
