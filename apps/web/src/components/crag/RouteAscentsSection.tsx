'use client'

import { isAscentSaveUncertain } from '@nobodyclimb/api-client'
import { useQueryClient } from '@tanstack/react-query'
import { isMatch } from 'date-fns'
import { LogIn, MountainSnow, Plus, Star, Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { AscentCard, AscentForm } from '@/components/ascent'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/use-toast'
import { Link } from '@/i18n/navigation'
import { useAuth } from '@/lib/hooks'
import { invalidateMyAscents, useAscents } from '@/lib/hooks/useAscents'
import {
  ASCENT_TYPE_DISPLAY,
  type RouteAscentSummary,
  type UserRouteAscent,
} from '@/lib/types/ascent'

interface RouteAscentsSectionProps {
  routeId: string
  routeName: string
  routeGrade?: string
}

function canShowPublicCard(ascent: UserRouteAscent) {
  return (
    ascent?.is_public === true &&
    typeof ascent.id === 'string' &&
    ascent.id.trim().length > 0 &&
    typeof ascent.ascent_type === 'string' &&
    Object.hasOwn(ASCENT_TYPE_DISPLAY, ascent.ascent_type) &&
    typeof ascent.ascent_date === 'string' &&
    Number.isFinite(Date.parse(ascent.ascent_date)) &&
    isMatch(ascent.ascent_date.slice(0, 10), 'yyyy-MM-dd')
  )
}

export function RouteAscentsSection(props: RouteAscentsSectionProps) {
  const { isSignedIn, user, isLoading } = useAuth()
  const owner = isSignedIn && !isLoading ? user?.id : undefined
  return <RouteRecords key={JSON.stringify([props.routeId, owner])} {...props} owner={owner} />
}

function RouteRecords({
  routeId,
  routeName,
  routeGrade,
  owner,
}: RouteAscentsSectionProps & { owner?: string }) {
  const t = useTranslations('CragPage')
  const isSignedIn = !!owner
  const { getRouteAscents, getRouteAscentSummary, createAscent } = useAscents(owner)
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const active = useRef(false)

  const [ascents, setAscents] = useState<UserRouteAscent[]>([])
  const [ascentSummary, setAscentSummary] = useState<RouteAscentSummary | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isAscentFormOpen, setIsAscentFormOpen] = useState(false)
  const [isAscentSubmitting, setIsAscentSubmitting] = useState(false)

  const [listVersion, setListVersion] = useState(0)
  const [summaryVersion, setSummaryVersion] = useState(0)

  useEffect(() => {
    active.current = true
    let cancelled = false
    getRouteAscents(routeId, { limit: 5 })
      .then((result) => {
        if (cancelled || !Array.isArray(result.data)) return
        const cards = result.data.filter(canShowPublicCard)
        // 讀取期間可能已經新增成功，只補入尚未顯示的紀錄。
        setAscents((saved) => {
          const ids = new Set(saved.map((row) => row.id))
          return [...saved, ...cards.filter((row) => !ids.has(row.id))]
        })
      })
      .catch(() => {
        // 保留頁面上已儲存的紀錄。
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })
    return () => {
      cancelled = true
      active.current = false
    }
  }, [getRouteAscents, routeId, listVersion])

  // 統計是獨立查詢，讀取失敗不可把已完成的新增改判為失敗。
  useEffect(() => {
    let cancelled = false
    getRouteAscentSummary(routeId)
      .catch(() => null)
      .then((summary) => {
        if (!cancelled) setAscentSummary(summary)
      })
    return () => {
      cancelled = true
    }
  }, [getRouteAscentSummary, routeId, summaryVersion])

  const handleCreateAscent = async (data: Parameters<typeof createAscent>[0]) => {
    if (!owner) return
    setIsAscentSubmitting(true)
    let newAscent: UserRouteAscent
    try {
      newAscent = await createAscent(data)
    } catch (error) {
      if (!active.current) return
      if (isAscentSaveUncertain(error)) {
        invalidateMyAscents(queryClient, owner)
      } else {
        toast({
          title: t('ascentFailed'),
          description: t('ascentFailedDesc'),
          variant: 'destructive',
        })
      }
      throw error
    } finally {
      setIsAscentSubmitting(false)
    }
    if (!active.current) return
    invalidateMyAscents(queryClient, owner)
    if (canShowPublicCard(newAscent)) {
      setAscents((prev) => [newAscent, ...prev.filter((row) => row.id !== newAscent.id)])
      setIsLoading(false)
    } else if (newAscent.is_public !== false) {
      // 收到識別碼就已儲存成功，缺少卡片資料時只重讀公開清單。
      setListVersion((version) => version + 1)
    }
    setSummaryVersion((version) => version + 1)
    toast({
      title: t('ascentSuccess'),
      description: t('ascentSuccessDesc'),
    })
  }

  return (
    <>
      <div className="mt-12 border-t pt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="border-l-4 border-[#FFE70C] pl-3 text-lg font-bold text-[#1B1A1A]">
            {t('ascentsTitle')}
          </h2>
          {isSignedIn ? (
            <Button size="sm" onClick={() => setIsAscentFormOpen(true)} className="gap-1">
              <Plus className="h-4 w-4" />
              {t('logAscent')}
            </Button>
          ) : (
            <Link href="/auth/login">
              <Button variant="outline" size="sm" className="gap-1">
                <LogIn className="h-4 w-4" />
                {t('loginToLog')}
              </Button>
            </Link>
          )}
        </div>

        {/* 統計摘要 */}
        {ascentSummary && (
          <div className="mb-6 grid grid-cols-3 gap-3">
            <div className="rounded-lg bg-gray-50 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-xs text-gray-500">
                <Users className="h-3 w-3" />
                {t('totalAscents')}
              </div>
              <div className="mt-1 text-xl font-bold text-[#1B1A1A]">
                {ascentSummary.total_ascents}
              </div>
            </div>
            <div className="rounded-lg bg-gray-50 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-xs text-gray-500">
                <MountainSnow className="h-3 w-3" />
                {t('uniqueClimbers')}
              </div>
              <div className="mt-1 text-xl font-bold text-[#1B1A1A]">
                {ascentSummary.unique_climbers}
              </div>
            </div>
            <div className="rounded-lg bg-gray-50 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-xs text-gray-500">
                <Star className="h-3 w-3" />
                {t('avgRating')}
              </div>
              <div className="mt-1 text-xl font-bold text-[#1B1A1A]">
                {ascentSummary.avg_rating?.toFixed(1) || '-'}
              </div>
            </div>
          </div>
        )}

        {/* 攀爬記錄列表 */}
        {isLoading ? (
          <div className="py-6 text-center text-gray-500">{t('storiesLoading')}</div>
        ) : ascents.length === 0 ? (
          <div className="rounded-lg bg-gray-50 py-6 text-center text-gray-500">
            <MountainSnow className="mx-auto mb-2 h-10 w-10 text-gray-300" />
            <p className="text-sm">{t('noAscents')}</p>
            {isSignedIn && (
              <Button
                variant="link"
                size="sm"
                onClick={() => setIsAscentFormOpen(true)}
                className="mt-2"
              >
                {t('beFirstToLog')}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {ascents.map((ascent) => (
              <AscentCard key={ascent.id} ascent={ascent} showRoute={false} />
            ))}
          </div>
        )}
      </div>

      <AscentForm
        routeId={routeId}
        routeName={routeName}
        routeGrade={routeGrade}
        open={isAscentFormOpen}
        onOpenChange={setIsAscentFormOpen}
        onSubmit={handleCreateAscent}
        isLoading={isAscentSubmitting}
      />
    </>
  )
}
