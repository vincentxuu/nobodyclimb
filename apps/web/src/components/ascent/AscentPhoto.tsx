'use client'

import { isAscentPhotoRef } from '@nobodyclimb/utils'
import { ImageOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ascentPhotoService } from '@/lib/api/services'
import { type AuthStore, useAuthStore } from '@/store/authStore'

interface PhotoProps {
  src: string
  alt: string
  className: string
}

export function photoViewer(state: AuthStore) {
  if (state.isLoading || state.status === 'idle') return undefined
  return state.status === 'signIn' ? state.user?.id : null
}

export function AscentPhoto(props: PhotoProps) {
  const userId = useAuthStore(photoViewer)
  if (userId === undefined && isAscentPhotoRef(props.src)) return null
  // 換帳號或切換燈箱圖片時先卸載舊圖，再抓取新內容。
  return <Photo key={JSON.stringify([userId, props.src])} {...props} userId={userId} />
}

function Photo({
  src,
  alt,
  className,
  userId,
}: PhotoProps & { userId: string | null | undefined }) {
  const managed = isAscentPhotoRef(src)
  const [url, setUrl] = useState<string | null>(managed ? null : src)
  const [failed, setFailed] = useState(false)
  // Blob 僅供目前的圖片使用，不放入共用快取或持久化狀態。
  useEffect(() => {
    if (!managed || userId === undefined) return
    const controller = new AbortController()
    let preview: string | undefined
    const current = () =>
      !controller.signal.aborted && photoViewer(useAuthStore.getState()) === userId
    ascentPhotoService
      .read(src, userId, controller.signal)
      .then((blob) => {
        if (!current()) return
        preview = URL.createObjectURL(blob)
        setUrl(preview)
      })
      .catch(() => {
        if (current()) setFailed(true)
      })
    return () => {
      controller.abort()
      if (preview) URL.revokeObjectURL(preview)
    }
  }, [managed, src, userId])
  if (failed)
    return (
      <span
        role="img"
        aria-label={alt}
        className="flex h-full w-full items-center justify-center text-gray-400"
      >
        <ImageOff aria-hidden="true" className="h-5 w-5" />
      </span>
    )
  if (!url) return <span aria-busy="true" className={className} />
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} className={className} onError={() => setFailed(true)} />
}
