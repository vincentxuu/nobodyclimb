import type { BucketListItem } from '@nobodyclimb/types'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { BucketListForm } from '../BucketListForm'

jest.mock('../../ui/Button', () => ({ Button: require('react-native').Text }))
jest.mock('../../ui/Text', () => ({ Text: require('react-native').Text }))
jest.mock('../../ui/Label', () => ({ Label: require('react-native').Text }))
jest.mock('../../ui/Select', () => ({ Select: () => null }))
jest.mock('../../ui/Input', () => ({ Input: require('react-native').TextInput }))
jest.mock('../../ui/TextArea', () => ({ TextArea: require('react-native').TextInput }))
jest.mock('../../ui/Switch', () => ({
  Switch: ({
    checked,
    onCheckedChange,
  }: {
    checked: boolean
    onCheckedChange: (value: boolean) => void
  }) => {
    const { Pressable } = require('react-native')
    return (
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked }}
        onPress={() => onCheckedChange(!checked)}
      />
    )
  },
}))

it.each([
  [null, false, false],
  [null, true, true],
  [true, false, true],
  [true, true, false],
  [false, true, true],
] as const)('公開設定原值 %s、切換 %s 後為 %s', async (initial, toggle, expected) => {
  const submit = jest.fn()
  const item = initial === null ? null : ({ title: '目標', is_public: initial } as BucketListItem)
  const screen = render(<BucketListForm item={item} onSubmit={submit} onCancel={jest.fn()} />)
  const visibility = () => screen.getAllByRole('switch')[1]
  expect(visibility().props.accessibilityState.checked).toBe(initial ?? false)
  if (toggle) fireEvent.press(visibility())
  if (!item) fireEvent.changeText(screen.getByPlaceholderText('例如：完攀龍洞校門口'), '目標')
  fireEvent.press(screen.getAllByText(item ? '儲存變更' : '新增目標').at(-1)!)
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  const data = submit.mock.calls[0][0]
  expect(data.is_public).toBe(expected)
  expect(data.visibility_confirmed).toBe(toggle ? true : undefined)
})
