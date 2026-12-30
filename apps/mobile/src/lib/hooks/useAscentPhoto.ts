import { isAscentPhotoRef } from '@nobodyclimb/utils'
import { File } from 'expo-file-system'
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator'
import { useCallback, useState } from 'react'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { ascentOwner } from './useAscents'

const MAX_BYTES = 500 * 1024

function assertOwner(owner: string) {
  if (ascentOwner(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

// 重新編碼並套用照片方向。壓縮失敗不可改送原始檔或改走公開相簿。
async function uploadPhoto(uri: string, owner: string) {
  let landscape = true
  for (const [edge, compress] of [
    [0, 0.82],
    [1600, 0.74],
    [1024, 0.65],
    [640, 0.55],
  ] as const) {
    assertOwner(owner)
    const result = await manipulateAsync(
      uri,
      edge ? [{ resize: landscape ? { width: edge } : { height: edge } }] : [],
      { format: SaveFormat.JPEG, compress }
    )
    if (result.uri === uri) throw new Error('未產生壓縮照片')
    const image = new File(result.uri)
    try {
      assertOwner(owner)
      landscape = result.width >= result.height
      if (image.size <= 0) throw new Error('無法讀取照片')
      if (image.size > MAX_BYTES) continue
      const body = new FormData()
      body.append('image', {
        name: 'ascent.jpg',
        type: 'image/jpeg',
        uri: image.uri,
      } as unknown as Blob)
      const { data } = await apiClient.post<{ success: boolean; data?: { url: string } }>(
        '/ascents/photos',
        body,
        {
          params: { expected_user_id: owner },
          headers: { 'Content-Type': 'multipart/form-data' },
        }
      )
      assertOwner(owner)
      if (!data.success || !data.data?.url || !isAscentPhotoRef(data.data.url))
        throw new Error('照片上傳失敗')
      return data.data.url
    } finally {
      if (image.exists) image.delete()
    }
  }
  throw new Error('照片壓縮後仍超過大小限制')
}

export function useAscentPhotoUpload() {
  const owner = useAuthStore(ascentOwner)
  const [pending, setPending] = useState(0)
  const upload = useCallback(
    async (uri: string) => {
      if (!owner) throw new Error('請先登入')
      setPending((n) => n + 1)
      try {
        return await uploadPhoto(uri, owner)
      } finally {
        setPending((n) => n - 1)
      }
    },
    [owner]
  )
  return { upload, uploading: pending > 0 }
}

// 訪客以 null 表示，未完成驗證時不要求圖片。
export function photoViewer(state: ReturnType<typeof useAuthStore.getState>) {
  if (state.isLoading) return undefined
  return state.status === 'signOut' ? null : ascentOwner(state)
}

export async function readAscentPhoto(ref: string, viewer: string | null, signal: AbortSignal) {
  if (!isAscentPhotoRef(ref) || signal.aborted || photoViewer(useAuthStore.getState()) !== viewer)
    throw new Error('無法讀取照片')
  const { data } = await apiClient.get<Blob>(ref, {
    responseType: 'blob',
    signal,
    params: viewer ? { expected_user_id: viewer } : undefined,
    headers: { 'Cache-Control': 'no-store' },
  })
  try {
    if (
      !data.size ||
      data.size > MAX_BYTES ||
      !/^image\/(jpeg|png|webp)$/.test(data.type) ||
      signal.aborted ||
      photoViewer(useAuthStore.getState()) !== viewer
    )
      throw new Error('無法讀取照片')
    const uri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('圖片格式錯誤'))
      reader.onerror = reader.onabort = () => reject(new Error('讀取照片失敗'))
      reader.readAsDataURL(data)
    })
    if (signal.aborted || photoViewer(useAuthStore.getState()) !== viewer)
      throw new Error('帳號已變更')
    return uri
  } finally {
    // React Native Blob 的原生記憶體在轉碼後即可釋放。
    const blob = data as Blob & { close?: () => void }
    blob.close?.()
  }
}
