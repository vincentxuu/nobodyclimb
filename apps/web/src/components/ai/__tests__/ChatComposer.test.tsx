import { fireEvent, render, screen } from '@testing-library/react'
import { ChatComposer } from '../ChatComposer'

it('停止按鈕只有圖示，串流中 Enter 不送出也不清空草稿', () => {
  const onSend = jest.fn()
  const onStop = jest.fn()
  const props = { value: '草稿', onChange: jest.fn(), onSend, onStop }
  const { rerender } = render(<ChatComposer {...props} busy />)
  const button = screen.getByRole('button', { name: '停止生成' })
  expect(button.textContent).toBe('')
  const input = screen.getByRole('textbox')
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(button)
  expect(onStop).toHaveBeenCalledTimes(1)
  expect(input).toHaveValue('草稿')
  rerender(<ChatComposer {...props} busy={false} />)
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(onSend).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledWith('草稿')
  expect(screen.getByRole('button', { name: '送出問題' })).toBeEnabled()
})
