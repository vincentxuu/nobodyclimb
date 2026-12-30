'use client'

import type { ComponentProps } from 'react'
import { PhotoUpload } from '@/components/ui/photo-upload'
import { ascentPhotoService } from '@/lib/api/services'
import { useAuthStore } from '@/store/authStore'
import { AscentPhoto, photoViewer } from './AscentPhoto'

type Props = Pick<
  ComponentProps<typeof PhotoUpload>,
  'photos' | 'onChange' | 'onUploadingChange' | 'maxPhotos' | 'disabled'
>

export function AscentPhotoUpload(props: Props) {
  const owner = useAuthStore(photoViewer)
  async function upload(file: File) {
    if (!owner || photoViewer(useAuthStore.getState()) !== owner)
      throw new Error('ascent_account_required')
    const result = await ascentPhotoService.uploadImage(file, owner)
    if (photoViewer(useAuthStore.getState()) !== owner) throw new Error('ascent_account_changed')
    return result
  }
  return (
    <PhotoUpload
      key={owner}
      {...props}
      disabled={props.disabled || !owner}
      uploadFn={upload}
      normalize
      renderPhoto={(src) => (
        <AscentPhoto src={src} alt="Uploaded" className="h-full w-full object-cover" />
      )}
    />
  )
}
