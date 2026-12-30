'use client'

import { useTranslations } from 'next-intl'
import type { AscentFormData } from '@/lib/types/ascent'

export function AscentVisibility({
  value,
  onChange,
  editing,
}: {
  value?: boolean
  onChange: (value: boolean | undefined) => void
  editing?: boolean
}) {
  const t = useTranslations('Ascent')
  return (
    <label className="block space-y-2 text-sm font-medium">
      <span>{t('form.visibility')}</span>
      <select
        className="block min-h-11 w-full rounded-md border border-wb-30 bg-background px-3 text-base text-foreground"
        value={value === undefined ? 'default' : value ? 'public' : 'private'}
        onChange={(event) =>
          onChange(event.target.value === 'default' ? undefined : event.target.value === 'public')
        }
      >
        {!editing && <option value="default">{t('form.visibilityDefault')}</option>}
        <option value="private">{t('form.visibilityPrivate')}</option>
        <option value="public">{t('form.visibilityPublic')}</option>
      </select>
    </label>
  )
}

// 略過未變更的可見範圍，避免在編輯其他欄位時覆蓋另一裝置的隱私設定。
export function withVisibility(
  { is_public, visibility_confirmed: _confirmed, ...fields }: AscentFormData,
  initial?: boolean
): AscentFormData {
  if (is_public === undefined || is_public === initial) return fields
  return is_public
    ? { ...fields, is_public: true, visibility_confirmed: true }
    : { ...fields, is_public: false }
}
