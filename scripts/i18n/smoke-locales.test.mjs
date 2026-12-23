import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

function smoke(status, challenge, lang = '', text = 'OK') {
  const mock = `globalThis.fetch = async (_, { headers }) => new Response(
    '<html lang="' + ('${lang}' || headers['accept-language']) + '"><title>Test</title><body>${text}</body></html>',
    {status: ${status}, headers: {'content-type':'text/html','cf-ray':'fixture-ray','cf-mitigated':'${challenge}'}})`
  return spawnSync(
    process.execPath,
    [
      '--import',
      'data:text/javascript,' + encodeURIComponent(mock),
      'scripts/i18n/smoke-locales.mjs',
      'http://127.0.0.1',
      '--strict',
    ],
    { encoding: 'utf8', env: {} }
  )
}

test('嚴格模式不得把 challenge 判定為完成', () => {
  for (const status of [403, 200]) {
    const result = smoke(status, 'challenge')
    assert.equal(result.status, 2)
    assert.match(result.stderr, /fixture-ray/)
  }
})

test('頁面無法核對與實際漏翻分開回報', () => {
  assert.equal(smoke(403, '').status, 2)
  assert.equal(smoke(200, '', 'zh-TW').status, 2)
  assert.equal(smoke(200, '', '', '確認').status, 1)
  assert.equal(smoke(200, '').status, 0)
})
