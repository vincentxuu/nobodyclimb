import { isAscentPhotoRef } from '@nobodyclimb/utils'
import { Image, type ImageProps } from 'expo-image'
import { useEffect, useState } from 'react'
import { photoViewer, readAscentPhoto } from '@/lib/hooks/useAscentPhoto'
import { useAuthStore } from '@/store/authStore'

type Props = Pick<ImageProps, 'style' | 'contentFit'> & { uri: string }

export function AscentPhoto({ uri, contentFit = 'cover', style }: Props) {
  if (!isAscentPhotoRef(uri)) {
    return /^https?:\/\//i.test(uri) ? (
      <Image source={{ uri }} style={style} contentFit={contentFit} />
    ) : null
  }
  return <ProtectedPhoto uri={uri} style={style} contentFit={contentFit} />
}

function ProtectedPhoto(props: Props) {
  const viewer = useAuthStore(photoViewer)
  if (viewer === undefined) return null
  return <PhotoBytes key={JSON.stringify([viewer, props.uri])} {...props} viewer={viewer} />
}

// 換帳號或換照片即卸載舊圖片。不把影像寫進 Query Cache 或原生圖片快取。
function PhotoBytes({ uri, viewer, style, contentFit }: Props & { viewer: string | null }) {
  const [source, setSource] = useState<string>()
  useEffect(() => {
    const controller = new AbortController()
    readAscentPhoto(uri, viewer, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setSource(data)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [uri, viewer])
  return source ? (
    <Image source={{ uri: source }} style={style} contentFit={contentFit} cachePolicy="none" />
  ) : null
}
