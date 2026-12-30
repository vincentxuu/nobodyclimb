'use client'

import {
  CONSENT_SCOPES,
  type ConsentRecord,
  PT_RESOURCES,
  type PtResource,
} from '@nobodyclimb/schemas'
import { ChevronLeft } from 'lucide-react'
import { useLocale, useNow, useTranslations } from 'next-intl'
import { useState } from 'react'
import ProfilePageLayout from '@/components/profile/layout/ProfilePageLayout'
import ProfilePageTitle from '@/components/profile/ProfilePageTitle'
import { Button } from '@/components/ui/button'
import { useConsentCenter } from '@/hooks/api/useConsentCenter'
import { Link } from '@/i18n/navigation'
import { toIntlLocale } from '@/lib/date-locale'
import { useAuthStore } from '@/store/authStore'

export default function ConsentCenterClient() {
  const userId = useAuthStore((state) =>
    state.status === 'signIn' && !state.isLoading ? state.user?.id : null
  )
  return userId ? <ConsentPanel key={userId} userId={userId} /> : null
}

function ConsentPanel({ userId }: { userId: string }) {
  const t = useTranslations('ProfilePage')
  const locale = useLocale()
  const { center, update } = useConsentCenter(userId)
  const now = useNow(center.data?.shares.length ? { updateInterval: 1000 } : undefined)
  const shares =
    center.data?.shares.filter((share) => Date.parse(share.expires_at) > now.getTime()) ?? []
  const busy = update.isPending || center.isFetching
  const conflict =
    (update.error as { response?: { status?: number } } | null)?.response?.status === 409

  return (
    <ProfilePageLayout>
      <div className="rounded-sm bg-white p-4 text-brand-dark sm:p-8 md:p-10">
        <Link
          href="/profile/settings"
          className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm hover:underline"
        >
          <ChevronLeft aria-hidden="true" size={16} />
          {t('settingsTitle')}
        </Link>
        <ProfilePageTitle title={t('consent.title')} />
        <p className="mb-3 text-sm leading-6 text-wb-80">{t('consent.intro')}</p>
        <Link
          href="/profile/ai-memory"
          className="inline-flex min-h-11 items-center text-sm underline"
        >
          {t('consent.manageMemory')}
        </Link>
        {process.env.NEXT_PUBLIC_ENABLE_AI_CHAT === 'true' && (
          <p className="mb-3 text-sm leading-6 text-wb-80">{t('consent.deleteConversation')}</p>
        )}
        {center.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 py-5">
            {t('consent.loadError')}
            <Button variant="secondary" disabled={busy} onClick={() => center.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : !center.data || !center.isFetchedAfterMount ? (
          <p role="status">{t('loading')}</p>
        ) : (
          <>
            <div className="min-h-6 text-sm">
              {update.isError ? (
                <p role="alert" className="text-red-800">
                  {conflict ? t('consent.conflict') : t('consent.saveError')}
                </p>
              ) : (
                <p role="status">
                  {update.isPending
                    ? t('consent.saving')
                    : update.isSuccess
                      ? t('consent.saved')
                      : null}
                </p>
              )}
            </div>
            <ul className="divide-y divide-wb-20 border-y border-wb-20">
              {CONSENT_SCOPES.map((scope) => {
                const record = center.data.consents.find((item) => item.scope === scope)
                if (scope === 'pt')
                  return (
                    <li key={scope} className="py-5">
                      <TherapistScope
                        key={center.data.readId}
                        record={record}
                        busy={busy}
                        onSave={(resources) => record && update.mutate({ record, resources })}
                      />
                    </li>
                  )
                const label = t(`consent.${scope}.name`)
                const action = record?.granted ? t('consent.withdraw') : t('consent.grant')
                return (
                  <li
                    key={scope}
                    className="flex flex-col justify-between gap-3 py-5 sm:flex-row sm:items-center"
                  >
                    <div>
                      <h2 className="font-semibold">{label}</h2>
                      <p id={scope} className="mt-1 text-sm leading-6 text-wb-80">
                        {t(`consent.${scope}.description`)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center justify-between gap-3">
                      <span className="text-sm">
                        {record?.granted ? t('consent.on') : t('consent.off')}
                      </span>
                      <Button
                        variant="secondary"
                        className="min-h-11"
                        aria-label={`${action} · ${label}`}
                        aria-describedby={scope}
                        disabled={busy || !record}
                        onClick={() => record && update.mutate({ record })}
                      >
                        {action}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
            <h2 className="mt-8 text-xl font-semibold">{t('consent.sharing')}</h2>
            {shares.length === 0 ? (
              <p className="mt-3 text-sm text-wb-80">{t('consent.empty')}</p>
            ) : (
              <ul className="divide-y divide-wb-20">
                {shares.map((share) => {
                  const resource = t(`consent.resource.${share.resource_type}`)
                  return (
                    <li
                      key={share.id}
                      className="flex flex-col justify-between gap-3 py-5 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                        <h3 className="font-semibold">
                          {t(`consent.${share.scope}.name`)} · {resource}
                        </h3>
                        <p>{t('consent.recipient', { id: share.recipient_id })}</p>
                        <time dateTime={share.expires_at}>
                          {t('consent.expires', {
                            date: new Date(share.expires_at).toLocaleString(toIntlLocale(locale), {
                              dateStyle: 'medium',
                              timeStyle: 'long',
                            }),
                          })}
                        </time>
                      </div>
                      <Button
                        variant="secondary"
                        className="min-h-11 shrink-0"
                        disabled={busy}
                        aria-label={t('consent.revokeLabel', { id: share.recipient_id, resource })}
                        onClick={() => update.mutate({ shareId: share.id })}
                      >
                        {t('consent.revoke')}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </ProfilePageLayout>
  )
}

function TherapistScope({
  record,
  busy,
  onSave,
}: {
  record: ConsentRecord | undefined
  busy: boolean
  onSave: (resources: PtResource[]) => void
}) {
  const t = useTranslations('ProfilePage')
  const saved = record?.granted ? (record.pt_resources ?? []) : []
  const [selected, setSelected] = useState<PtResource[]>(saved)
  const changed = PT_RESOURCES.some(
    (resource) => saved.includes(resource) !== selected.includes(resource)
  )
  return (
    <fieldset disabled={busy || !record} aria-describedby="pt-description" className="min-w-0">
      <legend className="w-full">
        <span className="flex items-center justify-between gap-3">
          <span className="font-semibold">{t('consent.pt.name')}</span>
          <span className="shrink-0 text-sm">
            {record?.granted ? t('consent.on') : t('consent.off')}
          </span>
        </span>
      </legend>
      <p className="mt-1 text-sm leading-6 text-wb-80" id="pt-description">
        {t('consent.pt.description')}
      </p>
      <div className="my-2 grid gap-x-3 text-sm sm:grid-cols-2">
        {PT_RESOURCES.map((resource) => (
          <label key={resource} className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={selected.includes(resource)}
              className="size-5 shrink-0 accent-brand-dark"
              onChange={(event) => {
                const checked = event.currentTarget.checked
                setSelected((current) =>
                  PT_RESOURCES.filter((item) =>
                    item === resource ? checked : current.includes(item)
                  )
                )
              }}
            />
            {t(`consent.resource.${resource}`)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          className="h-auto min-h-11 whitespace-normal"
          disabled={busy || !record || !changed}
          onClick={() => onSave(selected)}
        >
          {t('consent.pt.save')}
        </Button>
        {record?.granted && (
          <Button
            className="h-auto min-h-11 whitespace-normal"
            variant="secondary"
            disabled={busy}
            aria-label={`${t('consent.withdraw')} · ${t('consent.pt.name')}`}
            onClick={() => onSave([])}
          >
            {t('consent.withdraw')}
          </Button>
        )}
      </div>
    </fieldset>
  )
}
