import { createApiClient, isAscentSaveUncertain } from '@nobodyclimb/api-client'
import { CREATE_ASCENT_PATH } from '@nobodyclimb/constants'
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'

function makeClient(getRefreshToken = jest.fn()) {
  return createApiClient({
    baseURL: 'https://api.test/api/v1',
    retryDelay: 0,
    tokenStorage: {
      getAccessToken: jest.fn(),
      setAccessToken: jest.fn(),
      getRefreshToken,
      setRefreshToken: jest.fn(),
      removeTokens: jest.fn(),
      setTokens: jest.fn(),
    },
  })
}

function reply(config: InternalAxiosRequestConfig, status: number) {
  return {
    config,
    data: { success: status < 400, data: { id: 'r1' } },
    status,
    statusText: '',
    headers: {},
  }
}

describe.each(['/ascents', CREATE_ASCENT_PATH])('新增攀登紀錄 %s', (path) => {
  it.each([
    undefined,
    408,
    500,
    502,
    503,
    504,
    522,
  ])('第一次已寫入、回應遺失或狀態 %s 時不自動重送', async (status) => {
    const client = makeClient()
    const saved: string[] = []
    client.defaults.adapter = async (config) => {
      saved.push(config.data)
      if (saved.length === 1) {
        throw new AxiosError(
          '寫入後連線中斷',
          status ? 'ERR_BAD_RESPONSE' : 'ERR_NETWORK',
          config,
          undefined,
          status ? reply(config, status) : undefined
        )
      }
      return reply(config, 201)
    }
    const body = { route_id: 'r', ascent_type: 'redpoint' }
    await expect(client.post(path, body)).rejects.toBeInstanceOf(AxiosError)
    expect(saved).toHaveLength(1)
    // 使用者決定再次新增時，即使兩次內容完全相同，仍是一次新的操作。
    await expect(client.post(path, body)).resolves.toMatchObject({ status: 201 })
    expect(saved).toEqual([JSON.stringify(body), JSON.stringify(body)])
  })
})

it.each([
  ['get', '/ascents'],
  ['post', '/goals/drafts/a/confirm'],
])('保留原有重試行為 %s %s', async (method, url) => {
  const client = makeClient()
  let attempts = 0
  client.defaults.adapter = async (config) => {
    if (++attempts === 1) throw new AxiosError('連線中斷', 'ERR_NETWORK', config)
    return reply(config, 200)
  }
  await expect(client.request({ method, url })).resolves.toMatchObject({ status: 200 })
  expect(attempts).toBe(2)
})

it('登入續期後的新增若未收到回應，停止重送而且保留原來的錯誤', async () => {
  const client = makeClient(jest.fn(() => 'fixture'))
  const refresh = jest.spyOn(axios, 'post').mockResolvedValueOnce({
    data: { success: true, data: { access_token: 'fixture' } },
  })
  try {
    let attempts = 0
    const failed = new AxiosError('連線中斷', 'ERR_NETWORK')
    client.defaults.adapter = async (config) => {
      if (++attempts === 1)
        throw new AxiosError('需登入續期', 'ERR_BAD_REQUEST', config, undefined, reply(config, 401))
      failed.config = config
      throw failed
    }
    await expect(client.post(CREATE_ASCENT_PATH + '?source=form', {})).rejects.toBe(failed)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(attempts).toBe(2)
  } finally {
    refresh.mockRestore()
  }
})

it.each([
  [undefined, true],
  [403, true],
  [408, true],
  [503, true],
  [404, false],
  [409, false],
  [400, false],
] as const)('區分新增結果未明與明確拒絕 %s', (status, uncertain) => {
  const error = { isAxiosError: true, response: status ? { status } : undefined }
  expect(isAscentSaveUncertain(error)).toBe(uncertain)
  expect(isAscentSaveUncertain(new Error('未送出'))).toBe(false)
})

it.each([
  { data: undefined },
  { data: { success: true, data: {} } },
  { data: { success: true, data: { id: ' ' } } },
  { data: { success: false, data: { id: 'x' } } },
])('收到 2xx 但缺少有效的新增結果時不宣告成功或重送（%#）', async ({ data }) => {
  const client = makeClient()
  const send = jest.fn(async (config: InternalAxiosRequestConfig) => ({
    ...reply(config, 201),
    data,
  }))
  client.defaults.adapter = send
  await expect(
    client.post(CREATE_ASCENT_PATH, {}).then(() => false, isAscentSaveUncertain)
  ).resolves.toBe(true)
  expect(send).toHaveBeenCalledTimes(1)
})

it('既有新增操作內容已改變時提示核對，不將照片欄位錯誤也當成已處理', () => {
  const conflict = (error: string) => ({
    isAxiosError: true,
    response: { status: 409, data: { error } },
  })
  expect(isAscentSaveUncertain(conflict('AscentOperationConflict'))).toBe(true)
  expect(isAscentSaveUncertain(conflict('PhotoUnavailable'))).toBe(false)
})
