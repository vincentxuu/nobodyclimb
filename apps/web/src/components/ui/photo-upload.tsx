'use client'

import imageCompression from 'browser-image-compression'
import { ImagePlus, Loader2, Upload, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

const VALID_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_FILE_SIZE = 500 * 1024 // 500KB
const MAX_IMAGE_DIMENSION = 1920

interface PhotoUploadProps {
  photos: string[]
  onChange: (_photos: string[]) => void
  onUploadingChange?: (_uploading: boolean) => void
  maxPhotos?: number
  uploadFn: (_file: File) => Promise<{ data?: { url: string } }>
  renderPhoto?: (_url: string) => ReactNode
  normalize?: boolean
  disabled?: boolean
  className?: string
}

interface PhotoWithStatus {
  id: string
  preview: string
  url?: string
  status: 'uploading' | 'success' | 'error'
  error?: string
}

export function PhotoUpload({
  photos,
  onChange,
  onUploadingChange,
  maxPhotos = 5,
  uploadFn,
  renderPhoto,
  normalize = false,
  disabled = false,
  className,
}: PhotoUploadProps) {
  const t = useTranslations('Common')
  // 上傳期間使用者可能已移除照片，完成時只附加到最新清單。
  const latest = useRef(photos)
  latest.current = photos
  const append = useCallback(
    (added: typeof photos) => {
      const next = [...latest.current, ...added].slice(0, maxPhotos)
      latest.current = next
      onChange(next)
    },
    [onChange, maxPhotos]
  )
  const [uploadingPhotos, setUploadingPhotos] = useState<PhotoWithStatus[]>([])

  // 同時選取多批照片時須等全部完成。成功或失敗的暫留縮圖不阻擋提交。
  const uploading = uploadingPhotos.some((photo) => photo.status === 'uploading')
  useLayoutEffect(() => {
    onUploadingChange?.(uploading)
  }, [onUploadingChange, uploading])
  useLayoutEffect(() => () => onUploadingChange?.(false), [onUploadingChange])

  const previews = useRef(new Set<string>())
  useEffect(() => {
    const active = previews.current
    return () => {
      for (const url of active) URL.revokeObjectURL(url)
      active.clear()
    }
  }, [])

  const compressImage = useCallback(
    async (file: File): Promise<File> => {
      if (!normalize && file.size <= MAX_FILE_SIZE) {
        return file
      }

      const options = {
        maxSizeMB: MAX_FILE_SIZE / (1024 * 1024),
        maxWidthOrHeight: MAX_IMAGE_DIMENSION,
        useWebWorker: true,
        fileType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      }

      const result = await imageCompression(file, options)
      if (normalize && (result === file || result.size > MAX_FILE_SIZE))
        throw new Error('upload_failed')
      return result
    },
    [normalize]
  )

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const selectedFiles = e.target.files
      if (!selectedFiles || selectedFiles.length === 0) return

      const remainingSlots = maxPhotos - photos.length - uploadingPhotos.length
      if (remainingSlots <= 0) return

      const filesToProcess = Array.from(selectedFiles).slice(0, remainingSlots)

      // Validate file types
      const validFiles = filesToProcess.filter((file) => VALID_FILE_TYPES.includes(file.type))

      if (validFiles.length === 0) {
        e.target.value = ''
        return
      }

      // Add files to uploading state
      const newPhotos: PhotoWithStatus[] = validFiles.map((file) => ({
        id: crypto.randomUUID(),
        preview: URL.createObjectURL(file),
        status: 'uploading' as const,
      }))

      for (const photo of newPhotos) previews.current.add(photo.preview)
      setUploadingPhotos((prev) => [...prev, ...newPhotos])

      // Upload files
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i]
        const photoStatus = newPhotos[i]

        try {
          const compressedFile = await compressImage(file)
          if (!previews.current.has(photoStatus.preview)) return
          const result = await uploadFn(compressedFile)
          if (!previews.current.has(photoStatus.preview)) return

          if (result.data?.url) {
            setUploadingPhotos((prev) =>
              prev.map((p) =>
                p.id === photoStatus.id ? { ...p, status: 'success', url: result.data!.url } : p
              )
            )
            append([result.data.url])
          } else {
            throw new Error('Upload failed')
          }
        } catch {
          setUploadingPhotos((prev) =>
            prev.map((p) =>
              p.id === photoStatus.id ? { ...p, status: 'error', error: t('uploadFailed') } : p
            )
          )
        }
      }

      // Clean up completed uploads after a delay
      setTimeout(() => {
        for (const photo of newPhotos) {
          if (previews.current.delete(photo.preview)) URL.revokeObjectURL(photo.preview)
        }
        setUploadingPhotos((prev) =>
          prev.filter((photo) => !newPhotos.some((item) => item.id === photo.id))
        )
      }, 1000)

      e.target.value = ''
    },
    [photos, uploadingPhotos.length, maxPhotos, uploadFn, append, compressImage]
  )

  const removePhoto = (url: string) => {
    onChange(photos.filter((p) => p !== url))
  }

  const totalPhotos = photos.length + uploadingPhotos.length
  const canAddMore = totalPhotos < maxPhotos && !disabled

  return (
    <div className={cn('space-y-3', className)}>
      {/* Photo grid */}
      {(photos.length > 0 || uploadingPhotos.length > 0) && (
        <div className="grid grid-cols-5 gap-2">
          {photos.map((url) => (
            <div key={url} className="relative aspect-square rounded-md overflow-hidden group">
              {renderPhoto ? (
                renderPhoto(url)
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt="Uploaded" className="h-full w-full object-cover" />
              )}
              {!disabled && (
                <button
                  type="button"
                  aria-label={t('delete')}
                  onClick={() => removePhoto(url)}
                  className="absolute right-1 top-1 rounded-full bg-black/50 p-1 text-white md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-black/70"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
          {uploadingPhotos.map((photo) => (
            <div key={photo.id} className="relative aspect-square rounded-md overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.preview} alt="Uploading" className="h-full w-full object-cover" />
              <div
                className={cn(
                  'absolute inset-0 flex items-center justify-center',
                  photo.status === 'uploading' && 'bg-black/50',
                  photo.status === 'error' && 'bg-red-500/50'
                )}
              >
                {photo.status === 'uploading' && (
                  <Loader2 className="h-5 w-5 animate-spin text-white" />
                )}
                {photo.status === 'error' && <X className="h-5 w-5 text-white" />}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Upload button */}
      {canAddMore && (
        <label
          className={cn(
            'flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 transition-colors',
            'border-gray-200 hover:border-gray-300 hover:bg-gray-50',
            disabled && 'cursor-not-allowed opacity-50'
          )}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={handleFileChange}
            disabled={disabled}
            className="hidden"
          />
          {photos.length === 0 ? (
            <>
              <Upload className="h-5 w-5 text-gray-400" />
              <span className="text-sm text-gray-500">{t('addPhotos', { max: maxPhotos })}</span>
            </>
          ) : (
            <>
              <ImagePlus className="h-4 w-4 text-gray-400" />
              <span className="text-sm text-gray-500">
                {t('addMorePhotos', { count: photos.length, max: maxPhotos })}
              </span>
            </>
          )}
        </label>
      )}
    </div>
  )
}
