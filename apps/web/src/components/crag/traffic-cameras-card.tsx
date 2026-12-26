'use client'

import { AlertCircle, Camera, ExternalLink, Loader2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import React, { useCallback, useEffect, useState } from 'react'
import { API_BASE_URL } from '@/lib/constants'
import { toIntlLocale } from '@/lib/date-locale'

const MAX_CAMERAS_TO_SHOW = 6
const TRAFFIC_CAMERA_SERVICE_URL = 'https://www.1968services.tw/'

// 1968 的攝影機離線時仍回 HTTP 200，內容是一張正方形的「離線」預設圖（正常快照是 16:9），
// onError 抓不到，只能在載入後用長寬比判斷
const isOfflinePlaceholder = (img: HTMLImageElement) =>
  img.naturalWidth > 0 && img.naturalWidth === img.naturalHeight

// 1968 的攝影機名稱是與查詢點的距離（「194 公尺」「6.1 公里」），依語系重新格式化
const DISTANCE_LABEL = /^([\d.]+)\s*(公尺|公里)$/ // i18n-ignore

function formatCameraLabel(camera: CameraData, locale: string): string {
  const match = camera.camname.trim().match(DISTANCE_LABEL)
  if (match) {
    const unit = match[2] === '公里' ? 'kilometer' : 'meter' // i18n-ignore
    return new Intl.NumberFormat(toIntlLocale(locale), {
      style: 'unit',
      unit,
      unitDisplay: 'short',
      maximumFractionDigits: 1,
    }).format(Number(match[1]))
  }
  // 不是距離時（例如「台2線 87K+543」這類路名），非繁中頁改顯示攝影機代碼，不顯示中文
  return locale === 'zh' ? camera.camname : camera.camid.toUpperCase()
}

interface CameraData {
  camid: string
  camname: string
  camuri: string
  location: string
  latitude: number
  longitude: number
  direction?: string
}

interface TrafficCamerasCardProps {
  latitude: number
  longitude: number
}

export const TrafficCamerasCard: React.FC<TrafficCamerasCardProps> = ({ latitude, longitude }) => {
  const t = useTranslations('CragPage')
  const tCameras = useTranslations('TrafficCameras')
  const locale = useLocale()
  const [cameras, setCameras] = useState<CameraData[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedCamera, setSelectedCamera] = useState<CameraData | null>(null)
  const [offlineIds, setOfflineIds] = useState<Set<string>>(() => new Set())
  const [serviceMessage, setServiceMessage] = useState<string | null>(null)

  const markOffline = useCallback((camid: string) => {
    setOfflineIds((prev) => (prev.has(camid) ? prev : new Set(prev).add(camid)))
  }, [])

  const visibleCameras = cameras
    .filter((camera) => !offlineIds.has(camera.camid))
    .slice(0, MAX_CAMERAS_TO_SHOW)
  const activeCamera =
    selectedCamera && !offlineIds.has(selectedCamera.camid)
      ? selectedCamera
      : (visibleCameras[0] ?? null)

  const fetchCameras = useCallback(async () => {
    setLoading(true)
    setServiceMessage(null)

    try {
      // 透過後端代理呼叫 1968 API（避免 CORS 問題）
      const apiUrl = `${API_BASE_URL}/traffic/cameras?lat=${latitude}&lon=${longitude}`
      const response = await fetch(apiUrl)

      if (!response.ok) {
        throw new Error('無法取得攝影機資料')
      }

      const result = (await response.json()) as {
        success: boolean
        data?: CameraData[]
        message?: string
      }
      if (!result.success || !result.data) {
        throw new Error(result.message || 'API 回傳格式錯誤')
      }

      setCameras(result.data)
      setSelectedCamera(null)
      setOfflineIds(new Set())
    } catch (err) {
      console.error('Failed to fetch traffic cameras:', err)
      // 發生錯誤時設置服務訊息而非錯誤（更友善的使用者體驗）
      setServiceMessage(t('trafficCamerasUnavailable'))
    } finally {
      setLoading(false)
    }
  }, [latitude, longitude])

  useEffect(() => {
    fetchCameras()
  }, [fetchCameras])

  if (loading) {
    return (
      <div className="rounded-lg bg-white p-6 shadow-md">
        <h3 className="mb-4 flex items-center text-xl font-bold">
          <Camera size={20} className="mr-2 text-[#1B1A1A]" />
          {t('trafficCamerasTitle')}
        </h3>
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
          <span className="ml-2 text-gray-500">{t('loading')}</span>
        </div>
      </div>
    )
  }

  if (visibleCameras.length === 0) {
    return (
      <div className="rounded-lg bg-white p-6 shadow-md">
        <h3 className="mb-4 flex items-center text-xl font-bold">
          <Camera size={20} className="mr-2 text-[#1B1A1A]" />
          {t('trafficCamerasTitle')}
        </h3>
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <AlertCircle className="mb-2 h-8 w-8 text-gray-400" />
          <p className="mb-2 text-gray-500">{serviceMessage || t('trafficCamerasNone')}</p>
          <a
            href={TRAFFIC_CAMERA_SERVICE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 flex items-center gap-1 text-sm text-blue-500 hover:text-blue-700"
          >
            {t('trafficCamerasViewLink')}
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-lg bg-white p-6 shadow-md">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="flex items-center text-xl font-bold">
          <Camera size={20} className="mr-2 text-[#1B1A1A]" />
          {t('trafficCamerasTitle')}
        </h3>
        <a
          href={TRAFFIC_CAMERA_SERVICE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700"
        >
          {t('trafficCamerasService')}
          <ExternalLink size={14} />
        </a>
      </div>

      {/* 選中的攝影機影像 */}
      {activeCamera && (
        <div className="mb-4">
          <a
            href={`${TRAFFIC_CAMERA_SERVICE_URL}cam/${activeCamera.camid}`}
            target="_blank"
            rel="noopener noreferrer"
            className="group relative block aspect-video w-full overflow-hidden rounded-lg bg-gray-900"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activeCamera.camuri}
              alt={formatCameraLabel(activeCamera, locale)}
              onLoad={(e) => {
                if (isOfflinePlaceholder(e.currentTarget)) markOffline(activeCamera.camid)
              }}
              className="h-full w-full object-cover transition-opacity group-hover:opacity-80"
              onError={(e) => {
                const target = e.target as HTMLImageElement
                target.src = `data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="400" height="300"%3E%3Crect fill="%23333" width="400" height="300"/%3E%3Ctext fill="%23999" font-family="sans-serif" font-size="14" x="50%25" y="50%25" text-anchor="middle"%3E${encodeURIComponent(tCameras('imageFallbackView'))}%3C/text%3E%3C/svg%3E`
              }}
            />
            <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/30">
              <span className="rounded-full bg-white/90 px-3 py-1 text-sm font-medium text-gray-800 opacity-0 transition-opacity group-hover:opacity-100">
                {t('trafficCamerasClickView')}
              </span>
            </div>
          </a>
          <div className="mt-2 flex items-center justify-between">
            <p className="text-sm text-gray-600">
              {formatCameraLabel(activeCamera, locale)}
              {activeCamera.direction && ` - ${activeCamera.direction}`}
            </p>
            <a
              href={`${TRAFFIC_CAMERA_SERVICE_URL}cam/${activeCamera.camid}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-xs text-blue-500 hover:text-blue-700"
            >
              {t('trafficCamerasView')}
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      )}

      {/* 攝影機列表 */}
      <div className="grid grid-cols-3 gap-2">
        {visibleCameras.map((camera) => (
          <div
            key={camera.camid}
            className={`overflow-hidden rounded-lg border-2 transition-all ${
              activeCamera?.camid === camera.camid
                ? 'border-[#FFE70C]'
                : 'border-transparent hover:border-gray-300'
            }`}
          >
            <button
              onClick={() => setSelectedCamera(camera)}
              className="relative aspect-video w-full bg-gray-800"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={camera.camuri}
                alt={formatCameraLabel(camera, locale)}
                onLoad={(e) => {
                  if (isOfflinePlaceholder(e.currentTarget)) markOffline(camera.camid)
                }}
                className="h-full w-full object-cover"
                onError={(e) => {
                  const target = e.target as HTMLImageElement
                  target.src = `data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="200" height="150"%3E%3Crect fill="%23333" width="200" height="150"/%3E%3Ctext fill="%23666" font-family="sans-serif" font-size="10" x="50%25" y="50%25" text-anchor="middle"%3E${encodeURIComponent(tCameras('imageFallbackSelect'))}%3C/text%3E%3C/svg%3E`
                }}
              />
            </button>
            <a
              href={`${TRAFFIC_CAMERA_SERVICE_URL}cam/${camera.camid}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block truncate bg-gray-100 px-2 py-1 text-xs text-gray-600 hover:bg-gray-200 hover:text-blue-600"
              title={`${t('trafficCamerasView')} ${formatCameraLabel(camera, locale)}`}
            >
              {formatCameraLabel(camera, locale)}
            </a>
          </div>
        ))}
      </div>
    </div>
  )
}
