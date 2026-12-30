import { act, fireEvent, fireEventAsync, render } from '@testing-library/react-native'
import { AscentForm } from '../AscentForm'

it.each([
  [{ isAxiosError: true, response: { status: 503 } }, /請先查看個人攀登紀錄，避免重複新增/],
  [{ isAxiosError: true, response: { status: 401 } }, /請重新登入/],
  [{ isAxiosError: true, response: { status: 404 } }, /新增失敗，請確認欄位後再試一次/],
])('路線頁新增保留筆記，手動送出成功才清空 %j', async (error, message) => {
  const onSubmit = jest.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(undefined)
  const view = render(
    <AscentForm routeId="r" routeName="測試路線" routeGrade="5.9" onSubmit={onSubmit} />
  )
  fireEvent.changeText(view.getByPlaceholderText('攀登筆記...'), '攀登心得')
  const submit = () => fireEventAsync.press(view.getByRole('button', { name: '記錄攀登' }))
  await submit()
  expect(view.getByText(message)).toBeTruthy()
  expect(view.getByDisplayValue('攀登心得')).toBeTruthy()
  expect(onSubmit).toHaveBeenCalledTimes(1)
  await submit()
  expect(onSubmit).toHaveBeenCalledTimes(2)
  expect(onSubmit.mock.calls[1][0]).toEqual(onSubmit.mock.calls[0][0])
  expect(view.queryByDisplayValue('攀登心得')).toBeNull()
  expect(view.queryByText(message)).toBeNull()
})

it('同步連按只新增一次，成功清空表單後可另建一筆', async () => {
  const onSubmit = jest.fn().mockResolvedValue(undefined)
  const view = render(
    <AscentForm routeId="r" routeName="測試路線" routeGrade="5.9" onSubmit={onSubmit} />
  )
  const save = view.getByRole('button', { name: '記錄攀登' })
  await act(async () => {
    fireEvent.press(save)
    fireEvent.press(save)
  })
  expect(onSubmit).toHaveBeenCalledTimes(1)
  await fireEventAsync.press(save)
  expect(onSubmit).toHaveBeenCalledTimes(2)
})
