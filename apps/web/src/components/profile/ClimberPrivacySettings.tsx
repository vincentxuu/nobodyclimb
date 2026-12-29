'use client'

import type { AgeBand, ClimberPrivacy, ClimberPrivacyChange } from '@nobodyclimb/schemas'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useClimberPrivacy, useUpdateClimberPrivacy } from '@/hooks/api/useClimberPrivacy'
import { useAuthStore } from '@/store/authStore'

export function ClimberPrivacySettings() {
  const userId = useAuthStore((state) =>
    state.status === 'signIn' && !state.isLoading ? state.user?.id : null
  )
  return userId ? <PrivacyPanel key={userId} userId={userId} /> : null
}

function PrivacyPanel({ userId }: { userId: string }) {
  const t = useTranslations('ProfilePage')
  const settings = useClimberPrivacy(userId)
  const update = useUpdateClimberPrivacy(userId)
  const conflict =
    (update.error as { response?: { status?: number } } | null)?.response?.status === 409
  return (
    <section className="space-y-4 border-t border-wb-20 pt-6">
      <h2 className="text-lg font-semibold">{t('climberPrivacy.title')}</h2>
      <p className="text-sm leading-6 text-wb-80">{t('climberPrivacy.description')}</p>
      {settings.isError ? (
        <div role="alert">
          {t('climberPrivacy.loadError')}{' '}
          <Button variant="secondary" onClick={() => settings.refetch()}>
            {t('retry')}
          </Button>
        </div>
      ) : settings.data ? (
        <PrivacyForm
          key={settings.data.revision}
          current={settings.data}
          busy={update.isPending || settings.isFetching}
          onSave={update.mutate}
          onEdit={update.reset}
        />
      ) : (
        <p role="status">{t('loading')}</p>
      )}
      {update.isError ? (
        <p role="alert">
          {conflict ? t('climberPrivacy.conflict') : t('climberPrivacy.saveError')}
        </p>
      ) : update.isSuccess ? (
        <p role="status">{t('climberPrivacy.saved')}</p>
      ) : null}
    </section>
  )
}

function PrivacyForm({
  current,
  busy,
  onSave,
  onEdit,
}: {
  current: ClimberPrivacy
  busy: boolean
  onSave: (change: ClimberPrivacyChange) => void
  onEdit: () => void
}) {
  const t = useTranslations('ProfilePage')
  const [age, setAge] = useState(current.age_band)
  const [visibility, setVisibility] = useState(current.ascent_visibility)
  const changed = age !== current.age_band || visibility !== current.ascent_visibility
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (changed && !busy)
          onSave({ age_band: age, ascent_visibility: visibility, revision: current.revision })
      }}
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-4 md:grid-cols-2">
        <label className="min-w-0 space-y-2 text-sm font-medium">
          <span>{t('climberPrivacy.age')}</span>
          <select
            value={age}
            className="block min-h-11 w-full rounded-md border border-wb-30 bg-white px-3 text-base"
            onChange={(event) => {
              onEdit()
              const next = event.target.value as AgeBand
              setAge(next)
              if (next !== 'adult' && visibility === 'public') setVisibility('private')
            }}
          >
            <option value="unknown">{t('climberPrivacy.unknown')}</option>
            <option value="under_18">{t('climberPrivacy.minor')}</option>
            <option value="adult">{t('climberPrivacy.adult')}</option>
          </select>
        </label>
        <label className="min-w-0 space-y-2 text-sm font-medium">
          <span>{t('climberPrivacy.visibility')}</span>
          <select
            value={visibility}
            className="block min-h-11 w-full rounded-md border border-wb-30 bg-white px-3 text-base"
            onChange={(event) => {
              onEdit()
              setVisibility(event.target.value as ClimberPrivacyChange['ascent_visibility'])
            }}
          >
            <option value="default">
              {t('climberPrivacy.default', {
                value: age === 'adult' ? t('climberPrivacy.public') : t('climberPrivacy.private'),
              })}
            </option>
            <option value="private">{t('climberPrivacy.private')}</option>
            {age === 'adult' && <option value="public">{t('climberPrivacy.public')}</option>}
          </select>
        </label>
      </fieldset>
      <p className="text-sm text-wb-80">
        {t('climberPrivacy.current', {
          value: current.default_is_public
            ? t('climberPrivacy.public')
            : t('climberPrivacy.private'),
        })}
      </p>
      <Button type="submit" disabled={busy || !changed}>
        {t('climberPrivacy.save')}
      </Button>
    </form>
  )
}
