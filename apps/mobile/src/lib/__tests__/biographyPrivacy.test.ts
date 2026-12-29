import { mapProfileDataToApi } from '@/components/profile/mappers'
import { initialProfileData } from '@/components/profile/types'
import { apiClient } from '../api'
import { biographyService } from '../biographyService'

jest.mock('../api', () => ({ apiClient: { put: jest.fn(), post: jest.fn() } }))
it('註冊自動建立的人物誌為私密，只有確認公開後才在下一次更新發布', async () => {
  const put = apiClient.put as jest.Mock
  put.mockRejectedValueOnce({ response: { status: 404 } }).mockResolvedValueOnce({ data: {} })
  const result = await biographyService.updateRegistrationBiography({
    name: 'Alice',
    visibility: 'public',
  })
  expect(result.success).toBe(true)
  expect(apiClient.post).toHaveBeenCalledWith('/biographies', {
    name: '攀岩者',
    is_public: 0,
    visibility: 'private',
  })
  expect(put).toHaveBeenNthCalledWith(2, '/biographies/me', { name: 'Alice', visibility: 'public' })
})
it('新人物誌初始為私密，保留主動公開選擇，更新既有資料不修改非公開範圍', () => {
  expect(mapProfileDataToApi(initialProfileData)).toMatchObject({
    is_public: 0,
    visibility: 'private',
  })
  expect(mapProfileDataToApi({ ...initialProfileData, isPublic: true })).toMatchObject({
    is_public: 1,
    visibility: 'public',
  })
  expect(mapProfileDataToApi({ ...initialProfileData, biographyId: 'abc' })).not.toHaveProperty(
    'visibility'
  )
})
