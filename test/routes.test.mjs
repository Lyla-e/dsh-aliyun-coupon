/**
 * 宿主路由层的流程测试：用内存里的假凭据存储 + 假 fetch，不访问真实阿里云。
 * 覆盖：未配置 → 格式校验 → 测试连接（不保存）→ 保存被拒（不写存储）
 *      → 保存成功（权限失败也保存，页面可引导）→ 查询 → 缓存 → 刷新 → 删除。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply, inject, MAX_RESPONSE_BYTES } from '../index.js'

// 明显是占位值的测试夹具：分段拼接，避免被 GitHub 密钥扫描误判成真实凭据。
const AK_ID = ['LTAI', '5t', 'Test', 'Only', '00000000'].join('')
const AK_SECRET = ['Test', 'Only', 'NotReal', '0000000000000000'].join('')

function makeCtx(initial = {}, options = {}) {
  const routes = new Map()
  const store = new Map(Object.entries(initial))
  const ctx = {
    webServer: {
      register(route) {
        routes.set(route.path, route.handler)
        return () => routes.delete(route.path)
      },
    },
    credentials: {
      async resolve(ref) { return store.has(ref) ? { value: store.get(ref) } : null },
      async set(ref, value) {
        if (options.failSet?.(ref, value, store)) throw new Error(options.failSetMessage || `set failed: ${ref}`)
        store.set(ref, value)
      },
      async unset(ref) {
        if (options.failUnset?.(ref, store)) throw new Error(options.failUnsetMessage || `unset failed: ${ref}`)
        store.delete(ref)
      },
    },
    effect(fn) { this.disposable = fn() },
  }
  apply(ctx)
  return { ctx, routes, store }
}

function callRoute(handler, { method = 'GET', url = '/', body, headers = {}, remoteAddress = '127.0.0.1', host = '127.0.0.1:60460' } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
    const req = Readable.from(payload)
    req.method = method
    req.url = url
    req.headers = { host, ...headers }
    req.socket = { remoteAddress }
    let status = 0
    let text = ''
    const res = {
      writeHead(code) { status = code },
      end(chunk) {
        text += chunk ? String(chunk) : ''
        let json = null
        try { json = JSON.parse(text) } catch { json = null }
        resolve({ status, json, text })
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

function mockFetch(responder) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url))
    const action = parsed.searchParams.get('Action')
    calls.push({ action, version: parsed.searchParams.get('Version'), init })
    const reply = await responder(action, parsed, calls.length)
    if (reply instanceof Error) throw reply
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }
  return { calls, restore: () => { globalThis.fetch = original } }
}

const OK_COUPON = {
  Code: 'Success', RequestId: 'REQ-OK',
  Data: [{ CouponNo: 'ABCD12345678', CouponTypeName: '满减券', Amount: '300', RemainAmount: '280', Status: 'Available', StartTime: '2026-01-01T00:00:00Z', EndTime: '2027-01-01T00:00:00Z', Currency: 'CNY' }],
}
const FORBIDDEN = { status: 403, body: { Code: 'Forbidden.RAM', Message: `User not authorized ${AK_ID} / ${AK_SECRET}`, RequestId: 'REQ-PERM' } }
const NOT_FOUND = { status: 404, body: { Code: 'InvalidAccessKeyId.NotFound', Message: 'Specified access key is not found.', RequestId: 'REQ-NF' } }
const ENV_ID = ['LTAI', '5t', 'Env', 'Only', '22222222'].join('')
const ENV_SECRET = ['Env', 'Only', 'NotReal', '2222222222222222'].join('')

async function withEnv(overrides, fn) {
  const saved = {}
  for (const key of Object.keys(overrides)) {
    saved[key] = process.env[key]
    if (overrides[key] === undefined) delete process.env[key]
    else process.env[key] = overrides[key]
  }
  try {
    return await fn()
  } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

test('未配置时 overview 返回 unconfigured，且不请求阿里云', async () => {
  assert.ok(inject.includes('webServer') && inject.includes('credentials'))
  const { routes } = makeCtx()
  const mock = mockFetch(() => { throw new Error('should not fetch') })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.configured, false)
    assert.equal(res.json.outcome, 'unconfigured')
    assert.equal(mock.calls.length, 0)
  } finally { mock.restore() }
})

test('环境变量整对兜底：不与存储混用；删除本机凭证后仍显示 env 来源', async () => {
  await withEnv({ ALIYUN_ACCESS_KEY_ID: ENV_ID, ALIYUN_ACCESS_KEY_SECRET: ENV_SECRET }, async () => {
    // 存储里只有孤立的 ID：不能拿它配环境变量的 Secret，应整对使用环境变量。
    const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID })
    const usedIds = []
    const mock = mockFetch((action, parsed) => {
      usedIds.push(parsed.searchParams.get('AccessKeyId'))
      return action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } }
    })
    try {
      const overview = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(overview.json.outcome, 'coupons')
      assert.equal(overview.json.credentialSource, 'env')
      assert.ok(usedIds.length > 0 && usedIds.every(id => id === ENV_ID))
      assert.ok(!usedIds.includes(OLD_ID))

      const removed = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'DELETE' })
      assert.equal(removed.json.ok, true)
      assert.equal(removed.json.configured, true)
      assert.equal(removed.json.credentialSource, 'env')
      assert.equal(removed.json.maskedAccessKeyId, 'LTAI5t…2222')
      assert.equal(store.size, 0)

      const after = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(after.json.configured, true)
      assert.equal(after.json.credentialSource, 'env')
      assert.equal(after.json.outcome, 'coupons')
    } finally { mock.restore() }
  })
})

test('缓存键带掩码 ID 与凭据指纹：环境变量凭据变更后缓存立即失效', async () => {
  await withEnv({ ALIYUN_ACCESS_KEY_ID: ENV_ID, ALIYUN_ACCESS_KEY_SECRET: ENV_SECRET }, async () => {
    const { routes } = makeCtx()
    const ID2 = ['LTAI', '5t', 'Env', 'Two', '33333333'].join('')
    const SECRET2 = ['Env', 'Two', 'NotReal', '3333333333333333'].join('')
    const SECRET3 = ['Env', 'Only', 'Rotated', '9999999999999999'].join('')
    let step = 1
    const remainingByStep = { 1: 280, 2: 123, 3: 55 }
    const mock = mockFetch(action => action === 'DescribeCoupon'
      ? { body: { ...OK_COUPON, Data: [{ ...OK_COUPON.Data[0], RemainAmount: String(remainingByStep[step]) }] } }
      : { body: { Code: 'Success' } })
    try {
      const first = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(first.json.cached, false)
      assert.equal(first.json.maskedAccessKeyId, 'LTAI5t…2222')
      assert.equal(first.json.summary.remaining, 280)
      const before = mock.calls.length
      const hit = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(hit.json.cached, true)
      assert.equal(mock.calls.length, before)

      // 换了 ID：缓存键里的掩码 ID 变化，立即重新查询。
      step = 2
      process.env.ALIYUN_ACCESS_KEY_ID = ID2
      process.env.ALIYUN_ACCESS_KEY_SECRET = SECRET2
      const second = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(second.json.cached, false)
      assert.equal(second.json.maskedAccessKeyId, 'LTAI5t…3333')
      assert.equal(second.json.summary.remaining, 123)
      assert.equal(mock.calls.length, before + 1)

      // 同一 ID 换了 Secret：掩码 ID 相同但凭据指纹不同，同样不能复用旧缓存。
      step = 3
      process.env.ALIYUN_ACCESS_KEY_ID = ENV_ID
      process.env.ALIYUN_ACCESS_KEY_SECRET = SECRET3
      const third = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(third.json.cached, false)
      assert.equal(third.json.maskedAccessKeyId, 'LTAI5t…2222')
      assert.equal(third.json.summary.remaining, 55)
      assert.equal(mock.calls.length, before + 2)
    } finally { mock.restore() }
  })
})

test('存储凭证优先于环境变量，整对来自 store', async () => {
  await withEnv({ ALIYUN_ACCESS_KEY_ID: ENV_ID, ALIYUN_ACCESS_KEY_SECRET: ENV_SECRET }, async () => {
    const { routes } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET })
    const usedIds = []
    const mock = mockFetch((action, parsed) => {
      usedIds.push(parsed.searchParams.get('AccessKeyId'))
      return action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } }
    })
    try {
      const overview = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(overview.json.credentialSource, 'store')
      assert.ok(usedIds.length > 0 && usedIds.every(id => id === OLD_ID))
    } finally { mock.restore() }
  })
})

test('存储与环境各只有一半时不拼成一对：视为未配置', async () => {
  await withEnv({ ALIYUN_ACCESS_KEY_ID: ENV_ID, ALIYUN_ACCESS_KEY_SECRET: undefined }, async () => {
    const { routes } = makeCtx({ ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET })
    const mock = mockFetch(() => { throw new Error('should not fetch') })
    try {
      const overview = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(overview.json.configured, false)
      assert.equal(overview.json.outcome, 'unconfigured')
      assert.equal(mock.calls.length, 0)
    } finally { mock.restore() }
  })
})

test('状态变更接口拒绝跨站 / 非本机来源', async () => {
  const { routes, store } = makeCtx()
  const handler = routes.get('/api/dsh-aliyun-coupon/credentials')
  const evil = await callRoute(handler, { method: 'POST', headers: { origin: 'https://evil.example' }, body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
  assert.equal(evil.status, 403)
  assert.equal(evil.json.error.code, 'NotTrusted')
  const proxied = await callRoute(handler, { method: 'DELETE', headers: { 'x-forwarded-for': '127.0.0.1' } })
  assert.equal(proxied.status, 403)
  assert.equal(store.size, 0)
})

test('拒绝非回环 remoteAddress 与非本机 Host', async () => {
  const { routes, store } = makeCtx()
  const handler = routes.get('/api/dsh-aliyun-coupon/credentials')
  const remote = await callRoute(handler, { method: 'POST', remoteAddress: '192.168.1.5', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
  assert.equal(remote.status, 403)
  assert.equal(remote.json.error.code, 'NotTrusted')
  const host = await callRoute(handler, { method: 'POST', host: 'evil.example', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
  assert.equal(host.status, 403)
  assert.equal(host.json.error.code, 'NotTrusted')
  const lookalike = await callRoute(handler, { method: 'POST', headers: { origin: 'http://localhost.evil.example' }, body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
  assert.equal(lookalike.status, 403)
  assert.equal(lookalike.json.error.code, 'NotTrusted')
  assert.equal(store.size, 0)
})

test('拒绝 127. 前缀的域名（防 DNS rebinding）', async () => {
  const { routes, store } = makeCtx()
  const handler = routes.get('/api/dsh-aliyun-coupon/credentials')
  const host = await callRoute(handler, { method: 'POST', host: '127.evil.com:60460', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
  assert.equal(host.status, 403)
  assert.equal(host.json.error.code, 'NotTrusted')
  const origin = await callRoute(handler, { method: 'POST', headers: { origin: 'http://127.evil.com' }, body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
  assert.equal(origin.status, 403)
  assert.equal(origin.json.error.code, 'NotTrusted')
  const goodOrigin = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { headers: { origin: 'http://127.0.0.1:60460' } })
  assert.equal(goodOrigin.status, 200)
  assert.equal(store.size, 0)
})

test('格式不对时 400，并给出字段级错误码', async () => {
  const { routes } = makeCtx()
  const mock = mockFetch(() => { throw new Error('should not fetch') })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: 'sk-abc123', accessKeySecret: 'sk-xyz789' } })
    assert.equal(res.status, 400)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.validation.fields.length, 2)
    assert.ok(res.json.validation.fields.every(item => item.code === 'looksLikeBailianKey'))
    const testRes = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials/test'), { method: 'POST', body: 'not json' })
    assert.equal(testRes.status, 400)
    assert.equal(mock.calls.length, 0)
  } finally { mock.restore() }
})

test('测试连接成功：返回来源与诊断，但不写入凭据', async () => {
  const { routes, store } = makeCtx()
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success', Data: {} } })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials/test'), { method: 'POST', body: { accessKeyId: ` ${AK_ID} `, accessKeySecret: ` ${AK_SECRET} ` } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.source, 'DescribeCoupon')
    assert.equal(res.json.fallback, false)
    assert.equal(mock.calls[0].action, 'DescribeCoupon')
    assert.equal(mock.calls[0].version, '2023-09-30')
    assert.equal(store.size, 0)
    assert.ok(res.json.diagnostics.includes('DescribeCoupon(2023-09-30)'))
    assert.ok(!res.json.diagnostics.includes(AK_SECRET))
  } finally { mock.restore() }
})

test('Key 不存在：不保存（saved:false），并返回 invalid_key 引导', async () => {
  const { routes, store } = makeCtx()
  const mock = mockFetch(() => NOT_FOUND)
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.saved, false)
    assert.equal(res.json.guide.kind, 'invalid_key')
    assert.equal(res.json.error.code, 'InvalidAccessKeyId.NotFound')
    assert.equal(mock.calls.length, 2)
    assert.equal(store.size, 0)
    assert.ok(!JSON.stringify(res.json).includes(AK_SECRET), '响应中不应出现 Secret')
  } finally { mock.restore() }
})

test('网络错误/限流/上游 5xx/未知错误保存时不覆盖旧凭证，并提示可重试', async () => {
  const cases = [
    ['网络错误', () => new TypeError('fetch failed')],
    ['限流', () => ({ status: 503, body: { Code: 'Throttling.User', Message: 'Request was throttled.', RequestId: 'REQ-THROTTLE' } })],
    ['上游 5xx', () => ({ status: 500, body: { Code: 'InternalError', Message: 'Server error.', RequestId: 'REQ-500' } })],
    ['未知错误', () => ({ status: 400, body: { Code: 'SomethingUnexpected', Message: 'Unexpected failure.', RequestId: 'REQ-UNKNOWN' } })],
  ]
  for (const [label, reply] of cases) {
    const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET })
    const mock = mockFetch(reply)
    try {
      const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: NEW_ID, accessKeySecret: NEW_SECRET } })
      assert.equal(res.status, 200, label)
      assert.equal(res.json.ok, false, label)
      assert.equal(res.json.saved, false, label)
      assert.equal(res.json.retryable, true, label)
      assert.equal(res.json.keptExisting, true, label)
      assert.equal(res.json.credentialSource, 'store', label)
      assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), OLD_ID, `${label}：旧 ID 应保持不变`)
      assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), OLD_SECRET, `${label}：旧 Secret 应保持不变`)
      assert.ok(!JSON.stringify(res.json).includes(NEW_SECRET), `${label}：响应不含新 Secret`)
      assert.ok(!JSON.stringify(res.json).includes(OLD_SECRET), `${label}：响应不含旧 Secret`)
    } finally { mock.restore() }
  }
})

test('保存时没有旧凭证且遇到网络错误：不落盘，keptExisting:false', async () => {
  const { routes, store } = makeCtx()
  const mock = mockFetch(() => new TypeError('fetch failed'))
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    assert.equal(res.json.saved, false)
    assert.equal(res.json.retryable, true)
    assert.equal(res.json.keptExisting, false)
    assert.equal(store.size, 0)
  } finally { mock.restore() }
})

test('非权限类的业务错误（如未开通）也不落盘，且不标记为可重试', async () => {
  const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET })
  const mock = mockFetch(() => ({ status: 400, body: { Code: 'NotActivated', Message: 'Service is not activated.', RequestId: 'REQ-NA' } }))
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: NEW_ID, accessKeySecret: NEW_SECRET } })
    assert.equal(res.json.saved, false)
    assert.equal(res.json.retryable, false)
    assert.equal(res.json.keptExisting, true)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), OLD_ID)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), OLD_SECRET)
  } finally { mock.restore() }
})

test('保存成功：查询、缓存命中、强制刷新、删除', async () => {
  const { routes, store } = makeCtx()
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
  const realNow = Date.now
  try {
    const saved = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    assert.equal(saved.json.saved, true)
    assert.equal(saved.json.ok, true)
    assert.equal(saved.json.maskedAccessKeyId, 'LTAI5t…0000')
    assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), AK_ID)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), AK_SECRET)

    const before = mock.calls.length
    const first = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(first.json.ok, true)
    assert.equal(first.json.outcome, 'coupons')
    assert.equal(first.json.cached, false)
    assert.equal(first.json.summary.remaining, 280)
    assert.equal(first.json.coupons.length, 1)
    const second = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(second.json.cached, true)
    assert.equal(mock.calls.length, before + 1, '第二次读取应命中 60s 缓存')
    // refresh=1 有 5 秒最小间隔：把时钟拨过间隔后再验证真正的强制刷新。
    Date.now = () => realNow() + 6001
    const third = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview?refresh=1' })
    assert.equal(third.json.cached, false)
    assert.equal(mock.calls.length, before + 2)

    const removed = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'DELETE' })
    assert.equal(removed.json.configured, false)
    assert.equal(store.size, 0)
    const afterRemove = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(afterRemove.json.outcome, 'unconfigured')
  } finally { Date.now = realNow; mock.restore() }
})

test('refresh=1 有 5 秒最小间隔：间隔内返回上次结果并带 retryAfterMs，不打上游', async () => {
  const { routes } = makeCtx()
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
  const realNow = Date.now
  try {
    await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    const base = realNow()
    Date.now = () => base
    const first = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(first.json.cached, false)
    const before = mock.calls.length

    Date.now = () => base + 2000
    const early = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview?refresh=1' })
    assert.equal(early.json.ok, true)
    assert.equal(early.json.cached, true)
    assert.equal(early.json.refreshThrottled, true)
    assert.equal(early.json.retryAfterMs, 3000)
    assert.equal(early.json.coupons.length, 1)
    assert.equal(mock.calls.length, before, '5 秒内 refresh=1 不应请求上游')

    Date.now = () => base + 5000
    const later = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview?refresh=1' })
    assert.equal(later.json.cached, false)
    assert.equal(later.json.refreshThrottled, undefined)
    assert.equal(mock.calls.length, before + 1, '满 5 秒后允许真正刷新')
  } finally { Date.now = realNow; mock.restore() }
})

test('overview 并发请求合并为一次上游查询', async () => {
  const { routes } = makeCtx()
  let hold = false
  let release
  let markStarted
  const gate = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { markStarted = resolve })
  const mock = mockFetch(async action => {
    if (action === 'DescribeCoupon') {
      if (hold) { markStarted(); await gate }
      return { body: OK_COUPON }
    }
    return { body: { Code: 'Success' } }
  })
  try {
    await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    const before = mock.calls.length
    hold = true
    const url = '/api/dsh-aliyun-coupon/overview?refresh=1'
    const pending = [0, 1, 2].map(() => callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url }))
    await started
    release()
    const results = await Promise.all(pending)
    for (const res of results) {
      assert.equal(res.json.ok, true)
      assert.equal(res.json.cached, false)
      assert.equal(res.json.coupons.length, 1)
    }
    assert.equal(mock.calls.length, before + 1, '三个并发 overview 只能触发一轮上游请求')
  } finally { release(); mock.restore() }
})

test('callApi 禁止跟随重定向（redirect:error）', async () => {
  const { routes } = makeCtx()
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    assert.equal(res.json.saved, true)
    assert.equal(mock.calls.length >= 1, true)
    for (const call of mock.calls) {
      assert.equal(call.init?.redirect, 'error', '每次出网都必须禁止自动跟随重定向')
    }
  } finally { mock.restore() }
})

test('响应超过大小上限：返回 ResponseTooLarge，按上游故障处理且不落盘', async () => {
  const { routes, store } = makeCtx()
  const huge = { Code: 'Success', Data: [], Pad: 'x'.repeat(MAX_RESPONSE_BYTES + 1024) }
  const mock = mockFetch(() => ({ body: huge }))
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.saved, false)
    assert.equal(res.json.error.code, 'ResponseTooLarge')
    assert.equal(res.json.retryable, true, '超限属于上游故障，应允许重试')
    assert.equal(store.size, 0)
    assert.equal(mock.calls.length, 2, 'DescribeCoupon 与 QueryCashCoupons 都在读取响应时被截停')
  } finally { mock.restore() }
})

test('overview 透传分页信息：超过 50 张时全部返回并给出完整分页标记', async () => {
  const { routes } = makeCtx()
  const all = Array.from({ length: 60 }, (_, index) => ({
    CouponNo: `ROUTE${String(index).padStart(3, '0')}ABCDEF`,
    CouponTypeName: '满减券', Amount: '10', RemainAmount: '1', Status: 'Available', Currency: 'CNY',
  }))
  const mock = mockFetch((action, parsed) => {
    if (action !== 'DescribeCoupon') return { body: { Code: 'Success' } }
    const page = Number(parsed.searchParams.get('CurrentPage'))
    return { body: { Code: 'Success', Data: all.slice((page - 1) * 50, page * 50), TotalCount: all.length, PageSize: 50 } }
  })
  try {
    await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    const overview = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(overview.json.outcome, 'coupons')
    assert.equal(overview.json.coupons.length, 60)
    assert.equal(overview.json.summary.remaining, 60)
    assert.equal(overview.json.pagination.loadedCount, 60)
    assert.equal(overview.json.pagination.totalCount, 60)
    assert.equal(overview.json.pagination.complete, true)
    assert.equal(overview.json.pagination.pagesFetched, 2)
  } finally { mock.restore() }
})

const OLD_ID = AK_ID
const OLD_SECRET = AK_SECRET
const NEW_ID = ['LTAI', '5t', 'Test', 'Only', '11111111'].join('')
const NEW_SECRET = ['Test', 'Only', 'NotReal', '1111111111111111'].join('')

test('保存第二步失败：回滚旧凭据并如实报告，不留下错配对', async () => {
  const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET }, {
    failSet: (ref, value) => ref === 'ALIYUN_ACCESS_KEY_SECRET' && value === NEW_SECRET,
    failSetMessage: `disk full while writing ${NEW_SECRET} / ${OLD_SECRET}`,
  })
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: NEW_ID, accessKeySecret: NEW_SECRET } })
    assert.equal(res.status, 500)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.saved, false)
    assert.equal(res.json.partial, false)
    assert.equal(res.json.rolledBack, true)
    assert.equal(res.json.error.code, 'CredentialWriteFailed')
    assert.match(res.json.error.message, /已恢复原有凭据/)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), OLD_ID)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), OLD_SECRET)
    assert.ok(!JSON.stringify(res.json).includes(NEW_SECRET))
    assert.ok(!JSON.stringify(res.json).includes(OLD_SECRET))
  } finally { mock.restore() }
})

test('保存失败且回滚失败：报告 partial:true 与未完成状态', async () => {
  const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET }, {
    failSet: (ref, value) => (ref === 'ALIYUN_ACCESS_KEY_SECRET' && value === NEW_SECRET) || (ref === 'ALIYUN_ACCESS_KEY_ID' && value === OLD_ID),
    failSetMessage: `write failed ${NEW_SECRET}`,
  })
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: NEW_ID, accessKeySecret: NEW_SECRET } })
    assert.equal(res.status, 500)
    assert.equal(res.json.saved, false)
    assert.equal(res.json.partial, true)
    assert.equal(res.json.rolledBack, false)
    assert.equal(res.json.error.code, 'CredentialWriteFailed')
    assert.match(res.json.error.message, /自动回滚未完成/)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), NEW_ID)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), OLD_SECRET)
    assert.ok(!JSON.stringify(res.json).includes(NEW_SECRET))
  } finally { mock.restore() }
})

test('删除中途失败：恢复旧凭据，不留孤儿 Secret', async () => {
  const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET }, {
    failUnset: ref => ref === 'ALIYUN_ACCESS_KEY_ID',
  })
  const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'DELETE' })
  assert.equal(res.status, 500)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.partial, false)
  assert.equal(res.json.rolledBack, true)
  assert.equal(res.json.error.code, 'CredentialDeleteFailed')
  assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), OLD_ID)
  assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), OLD_SECRET)
})

test('删除失败且回滚失败：不留孤儿 Secret，报告 partial:true', async () => {
  const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET }, {
    failUnset: ref => ref === 'ALIYUN_ACCESS_KEY_ID',
    failSet: (ref, value) => ref === 'ALIYUN_ACCESS_KEY_SECRET' && value === OLD_SECRET,
  })
  const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'DELETE' })
  assert.equal(res.status, 500)
  assert.equal(res.json.partial, true)
  assert.equal(res.json.rolledBack, false)
  assert.equal(res.json.error.code, 'CredentialDeleteFailed')
  assert.match(res.json.error.message, /自动回滚未完成/)
  assert.equal(store.has('ALIYUN_ACCESS_KEY_SECRET'), false)
  assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), OLD_ID)
  assert.ok(!JSON.stringify(res.json).includes(OLD_SECRET))
})

test('保存时权限不足：凭证照存但 ok:false；overview 给出 no_permission 引导与脱敏诊断', async () => {
  const { routes, store } = makeCtx()
  const mock = mockFetch(() => FORBIDDEN)
  try {
    const saved = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    assert.equal(saved.json.saved, true)
    assert.equal(saved.json.ok, false)
    assert.equal(saved.json.guide.kind, 'permission')
    assert.equal(store.size, 2)

    const overview = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(overview.json.ok, false)
    assert.equal(overview.json.outcome, 'no_permission')
    assert.equal(overview.json.guide.kind, 'permission')
    assert.ok(Array.isArray(overview.json.guide.zh.steps) && overview.json.guide.zh.steps.length > 0)
    assert.ok(overview.json.diagnostics.includes('Forbidden.RAM'))
    assert.ok(!overview.json.diagnostics.includes(AK_SECRET))
    assert.ok(!overview.json.diagnostics.includes(AK_ID))
    assert.ok(!overview.json.error.message.includes(AK_SECRET))
    assert.ok(!overview.json.error.message.includes(AK_ID))

    // 失败不缓存：恢复权限后下一次读取立即成功，无需 refresh。
    mock.restore()
    const mock2 = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
    try {
      const recovered = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
      assert.equal(recovered.json.ok, true)
      assert.equal(recovered.json.outcome, 'coupons')
    } finally { mock2.restore() }
  } finally { mock.restore() }
})

test('两个接口都成功但为空：探针成功 → empty + verified:true', async () => {
  const { routes } = makeCtx()
  const mock = mockFetch(action => {
    if (action === 'QueryAccountBalance') return { body: { Code: 'Success', Data: { AvailableBalance: '0' } } }
    return { body: { Code: 'Success', Data: action === 'DescribeCoupon' ? [] : { CashCoupon: [] } } }
  })
  try {
    await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(res.json.ok, true)
    assert.equal(res.json.outcome, 'empty')
    assert.equal(res.json.emptyCheck.verified, true)
    assert.equal(res.json.emptyCheck.probe, 'QueryAccountBalance')
    assert.ok(res.json.diagnostics.includes('空列表校验'))
    const actions = mock.calls.map(call => call.action)
    assert.deepEqual(actions.slice(-3), ['DescribeCoupon', 'QueryCashCoupons', 'QueryAccountBalance'])
  } finally { mock.restore() }
})

test('一个券接口成功为空、另一个被拒：overview 优先 empty 三态，权限失败进入诊断', async () => {
  const { routes } = makeCtx()
  const mock = mockFetch(action => {
    if (action === 'DescribeCoupon') return { body: { Code: 'Success', Data: [], TotalCount: 0 } }
    if (action === 'QueryCashCoupons') return FORBIDDEN
    return { body: { Code: 'Success', Data: { AvailableBalance: '0' } } }
  })
  try {
    await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: AK_ID, accessKeySecret: AK_SECRET } })
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/overview'), { url: '/api/dsh-aliyun-coupon/overview' })
    assert.equal(res.json.ok, true)
    assert.equal(res.json.outcome, 'empty')
    assert.equal(res.json.emptyCheck.verified, false)
    assert.equal(res.json.emptyCheck.code, 'Forbidden.RAM')
    assert.equal(res.json.emptyCheck.failedApi, 'QueryCashCoupons')
    assert.equal(res.json.emptyCheck.guide.kind, 'permission')
    assert.match(res.json.diagnostics, /QueryCashCoupons\(2017-12-14\): 失败 Forbidden\.RAM/)
    assert.match(res.json.diagnostics, /空列表校验: 券接口 QueryCashCoupons 被拒绝（Forbidden\.RAM）/)
    assert.ok(!res.json.diagnostics.includes(AK_SECRET))
    assert.deepEqual(mock.calls.map(call => call.action), ['DescribeCoupon', 'QueryCashCoupons', 'QueryAccountBalance', 'DescribeCoupon', 'QueryCashCoupons', 'QueryAccountBalance'])
  } finally { mock.restore() }
})

test('保存第二步失败的 CredentialWriteFailed：先脱敏再截断，跨边界的新 Secret 不泄漏', async () => {
  const longPrefix = 'x'.repeat(275)
  const { routes, store } = makeCtx({ ALIYUN_ACCESS_KEY_ID: OLD_ID, ALIYUN_ACCESS_KEY_SECRET: OLD_SECRET }, {
    failSet: (ref, value) => ref === 'ALIYUN_ACCESS_KEY_SECRET' && value === NEW_SECRET,
    failSetMessage: `${longPrefix}${NEW_SECRET} / ${OLD_SECRET}`,
  })
  const mock = mockFetch(action => action === 'DescribeCoupon' ? { body: OK_COUPON } : { body: { Code: 'Success' } })
  try {
    const res = await callRoute(routes.get('/api/dsh-aliyun-coupon/credentials'), { method: 'POST', body: { accessKeyId: NEW_ID, accessKeySecret: NEW_SECRET } })
    assert.equal(res.status, 500)
    assert.equal(res.json.error.code, 'CredentialWriteFailed')
    assert.ok(res.json.error.message.length <= 300)
    assert.ok(res.json.error.message.includes(`${longPrefix}[red`), '应先替换完整 Secret 再截断')
    assert.ok(!res.json.error.message.includes(NEW_SECRET.slice(0, 8)))
    assert.ok(!res.json.error.message.includes(OLD_SECRET.slice(0, 8)))
    assert.ok(!JSON.stringify(res.json).includes(NEW_SECRET.slice(0, 8)))
    assert.ok(!JSON.stringify(res.json).includes(OLD_SECRET.slice(0, 8)))
    assert.equal(store.get('ALIYUN_ACCESS_KEY_ID'), OLD_ID)
    assert.equal(store.get('ALIYUN_ACCESS_KEY_SECRET'), OLD_SECRET)
  } finally { mock.restore() }
})
