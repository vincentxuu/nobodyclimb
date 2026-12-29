import { fireEvent, render, screen } from '@testing-library/react'
import { ClimbingFootprintsEditor } from '@/components/biography/climbing-footprints-editor'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/lib/hooks/useCountryName', () => ({ useCountryName: () => (name: string) => name }))

it('新增足跡預設不公開，前一次主動勾選不會延續到下一筆', () => {
  const save = jest.fn()
  render(<ClimbingFootprintsEditor locations={[]} onChange={save} />)
  for (const share of [true, false]) {
    fireEvent.click(screen.getByText('footprintsAddButton'))
    const box = screen.getByRole('checkbox') as HTMLInputElement
    expect(box.checked).toBe(false)
    if (share) fireEvent.click(box)
    fireEvent.change(screen.getByPlaceholderText('footprintsLocationNamePlaceholder'), {
      target: { value: '岩場' },
    })
    fireEvent.click(screen.getByText('footprintsAddButtonForm'))
    expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ is_public: share })])
  }
})
