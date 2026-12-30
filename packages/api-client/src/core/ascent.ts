import { CREATE_ASCENT_PATH } from '@nobodyclimb/constants'
import axios, { AxiosError, type AxiosRequestConfig, type AxiosResponse } from 'axios'

/** 新、舊新增端點每次都會建立一筆紀錄。未收到回應也可能已經寫入。 */
export function isAscentCreateRequest({ method, url }: AxiosRequestConfig): boolean {
  if (method?.toLowerCase() !== 'post' || !url) return false
  const path = url.split(/[?#]/, 1)[0].replace(/\/$/, '')
  return path === CREATE_ASCENT_PATH || path === '/ascents'
}

/** 登入頁、空內容或不完整的成功回應都無法證明新增成功。 */
export function checkAscentReceipt(response: AxiosResponse): AxiosResponse {
  if (!isAscentCreateRequest(response.config)) return response
  const { success, data } = response.data ?? {}
  if (success !== true || typeof data?.id !== 'string' || !data.id.trim()) {
    throw new AxiosError(
      '無法確認新增結果',
      AxiosError.ERR_BAD_RESPONSE,
      response.config,
      response.request,
      response
    )
  }
  return response
}

/** 無法判斷寫入結果時，讓使用者先檢查個人紀錄，避免誤導重送。 */
export function isAscentSaveUncertain(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  const status = error.response?.status
  if (status === 409) return error.response?.data?.error === 'AscentOperationConflict'
  // API 寫入後會重新讀取紀錄，若這時無法讀取也可能回傳 403。
  return (
    !status || status < 300 || status === 403 || status === 408 || status === 410 || status >= 500
  )
}
