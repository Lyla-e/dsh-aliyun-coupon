import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fromCashCoupon,
  fromDescribeCoupon,
  maskCouponNo,
  normalizeStatus,
  pickPrimaryError,
  queryCoupons,
  summarize,
  toErrorInfo,
  verifyCredentials,
} from '../lib/query.js'

const ID = 'LTAI5tAbCdEfGhIjKlMnOp'
const SECRET = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123'

class MockApiError extends Error {
  constructor(code, message = code, extra = {}) {
    super(message)
    this.code = code
    Object.assign(this, extra)
  }
}

/** handlers: { [action]: object | Error | (args) => object }；没有处理器的 action 视为 test 漏配。 */
function mockApi(handlers) {
  const calls = []
  const fn = async (action, version, params, accessKeyId, accessKeySecret) => {
    calls.push({ action, version, params, accessKeyId, accessKeySecret })
    const handler = handlers[action]
    if (handler === undefined) throw new MockApiError('UnexpectedAction', `no handler for ${action}`)
    if (handler instanceof Error) throw handler
    return typeof handler === 'function' ? handler({ action, version, params }) : handler
  }
  return { fn, calls }
}

const describeBody = (list) => ({ Data: list })
const cashBody = (list) => ({ Data: { CashCoupon: list } })

const describeItem = (overrides = {}) => ({
  CouponNo: 'ABCD1234567890EFGH',
  CouponTypeName: '抵用券',
  Amount: '300.00',
  RemainAmount: '218.50',
  Status: 'Available',
  StartTime: '2026-12-01 00:00:00',
  EndTime: '2027-03-01 23:59:59',
  Currency: 'CNY',
  ItemNames: ['ECS', 'OSS'],
  Remark: '新用户礼包',
  MoneyLimit: '满 100 可用',
  ...overrides,
})

test('字段归一化与旧版保持一致', () => {
  assert.equal(normalizeStatus('Available'), 'available')
  assert.equal(normalizeStatus('EXPIRED'), 'expired')
  assert.equal(normalizeStatus('Used'), 'used')
  assert.equal(normalizeStatus('Cancelled'), 'used')
  assert.equal(normalizeStatus('weird'), 'other')
  assert.equal(maskCouponNo('ABCD1234567890EFGH'), 'ABCD****EFGH')
  assert.equal(maskCouponNo('SHORT'), 'SHORT')

  const d = fromDescribeCoupon(describeItem())
  assert.equal(d.no, 'ABCD****EFGH')
  assert.equal(d.remaining, 218.5)
  assert.equal(d.amount, 300)
  assert.equal(d.type, '抵用券')
  assert.equal(d.status, 'available')
  assert.equal(d.scope, 'ECS、OSS')
  assert.equal(d.currency, 'CNY')

  const c = fromCashCoupon({ CashCouponNo: 'CASH12345678', NominalValue: '50', Balance: '20', Status: 'Available', EffectiveTime: 'a', ExpiryTime: 'b', ApplicableProducts: 'ECS', ApplicableScenarios: '按量付费' })
  assert.equal(c.no, 'CASH****5678')
  assert.equal(c.amount, 50)
  assert.equal(c.remaining, 20)
  assert.equal(c.scope, 'ECS · 按量付费')
})

test('normalizeStatus 先判 Unused/NotUsed 再判 used，不把未使用误判成已用完', () => {
  assert.equal(normalizeStatus('Unused'), 'available')
  assert.equal(normalizeStatus('UNUSED'), 'available')
  assert.equal(normalizeStatus('NotUsed'), 'available')
  assert.equal(normalizeStatus('NOT_USED'), 'available')
  assert.equal(normalizeStatus('not used'), 'available')
  assert.equal(normalizeStatus('used'), 'used')
  assert.equal(fromDescribeCoupon(describeItem({ Status: 'Unused' })).status, 'available')
  assert.equal(fromCashCoupon({ CashCouponNo: 'CASH12345678', Status: 'NotUsed' }).status, 'available')
})

test('summarize 只把可用券计入剩余/面额，并给出最近到期', () => {
  const coupons = [
    fromDescribeCoupon(describeItem({ RemainAmount: '100', Amount: '200', EndTime: '2027-03-01' })),
    fromDescribeCoupon(describeItem({ CouponNo: 'ZZZZ12345678', RemainAmount: '30', Amount: '50', EndTime: '2027-01-15' })),
    fromDescribeCoupon(describeItem({ CouponNo: 'YYYY12345678', RemainAmount: '80', Amount: '300', Status: 'Expired', EndTime: '2026-01-01' })),
  ]
  const summary = summarize(coupons)
  assert.equal(summary.remaining, 130)
  assert.equal(summary.faceValue, 250)
  assert.equal(summary.used, 120)
  assert.equal(summary.availableCount, 2)
  assert.equal(summary.totalCount, 3)
  assert.equal(summary.currency, 'CNY')
  assert.equal(summary.nextExpiry.at, '2027-01-15')
  assert.equal(summary.nextExpiry.no, 'ZZZZ****5678')
})

test('DescribeCoupon 有数据：成功，不再调用旧接口', async () => {
  const api = mockApi({ DescribeCoupon: describeBody([describeItem()]) })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.source, 'DescribeCoupon')
  assert.equal(result.coupons.length, 1)
  assert.equal(result.coupons[0].remaining, 218.5)
  assert.deepEqual(api.calls.map(call => call.action), ['DescribeCoupon'])
  assert.equal(api.calls[0].version, '2023-09-30')
  assert.equal(api.calls[0].accessKeyId, ID)
})

test('DescribeCoupon 按 TotalCount 翻页取全，不再截断在第一页 50 张', async () => {
  const all = Array.from({ length: 120 }, (_, index) => describeItem({
    CouponNo: `PAGE${String(index).padStart(4, '0')}ABCDEF`,
    RemainAmount: '1',
    Amount: '2',
  }))
  const api = mockApi({
    DescribeCoupon: ({ params }) => {
      assert.equal(params.PageSize, 50)
      const start = (params.CurrentPage - 1) * 50
      return { Data: all.slice(start, start + 50), TotalCount: all.length, PageSize: 50 }
    },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.source, 'DescribeCoupon')
  assert.equal(result.coupons.length, 120)
  assert.equal(result.pagination.loadedCount, 120)
  assert.equal(result.pagination.totalCount, 120)
  assert.equal(result.pagination.pagesFetched, 3)
  assert.equal(result.pagination.complete, true)
  assert.equal(result.pagination.truncated, false)
  assert.deepEqual(api.calls.map(call => call.params.CurrentPage), [1, 2, 3])
  assert.ok(api.calls.every(call => call.action === 'DescribeCoupon'))
})

test('DescribeCoupon 后续页失败：保留已取到的券，但明确标记数据不完整并带失败原因', async () => {
  const firstPage = Array.from({ length: 50 }, (_, index) => describeItem({ CouponNo: `FAIL${String(index).padStart(4, '0')}ABCDEF` }))
  const api = mockApi({
    DescribeCoupon: ({ params }) => {
      if (params.CurrentPage === 1) return { Data: firstPage, TotalCount: 120 }
      throw new MockApiError('Throttling.User', 'slow down')
    },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.coupons.length, 50)
  assert.equal(result.pagination.complete, false)
  assert.equal(result.pagination.pagesFetched, 1)
  assert.equal(result.pagination.totalCount, 120)
  assert.equal(result.pagination.error.code, 'Throttling.User')
  assert.equal(result.pagination.truncated, false)
  assert.ok(!api.calls.some(call => call.action === 'QueryCashCoupons'), '已取到部分新接口数据时不应回退旧接口')
})

test('DescribeCoupon 声称还有更多但返回短页/空页：标记不完整，不谎报完整', async () => {
  const api = mockApi({
    DescribeCoupon: ({ params }) => params.CurrentPage === 1
      ? { Data: Array.from({ length: 10 }, (_, index) => describeItem({ CouponNo: `SHORT${String(index).padStart(3, '0')}ABCDEF` })), TotalCount: 100 }
      : { Data: [], TotalCount: 100 },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.coupons.length, 10)
  assert.equal(result.pagination.complete, false)
  assert.equal(result.pagination.truncated, true)
  assert.equal(result.pagination.totalCount, 100)
  assert.deepEqual(api.calls.map(call => call.params.CurrentPage), [1])
})

test('DescribeCoupon 达到安全翻页上限：明确标记截断而非无限请求', async () => {
  const api = mockApi({
    DescribeCoupon: ({ params }) => ({
      Data: Array.from({ length: 50 }, (_, index) => describeItem({ CouponNo: `CAP${params.CurrentPage}-${index}-ABCDEF` })),
      TotalCount: 99999,
    }),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.coupons.length, 5000)
  assert.equal(result.pagination.pagesFetched, 100)
  assert.equal(result.pagination.complete, false)
  assert.equal(result.pagination.truncated, true)
  assert.equal(api.calls.length, 100)
})

test('DescribeCoupon 为空时回退 QueryCashCoupons，旧接口有数据则成功', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: cashBody([{ CashCouponNo: 'CASH12345678', NominalValue: '300', Balance: '120', Status: 'Available' }]),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.source, 'QueryCashCoupons')
  assert.equal(result.coupons[0].remaining, 120)
  assert.deepEqual(api.calls.map(call => call.action), ['DescribeCoupon', 'QueryCashCoupons'])
  assert.equal(api.calls[1].version, '2017-12-14')
})

test('DescribeCoupon 被拒（无权限）时仍回退旧接口，旧接口有数据即成功', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('NoPermission', 'denied'),
    QueryCashCoupons: cashBody([{ CashCouponNo: 'CASH12345678', NominalValue: '300', Balance: '120', Status: 'Available' }]),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'ok')
  assert.equal(result.source, 'QueryCashCoupons')
  const failedAttempt = result.attempts.find(attempt => !attempt.ok)
  assert.equal(failedAttempt.error.code, 'NoPermission')
})

test('两个接口都无权限：归为 no_permission，而不是空列表', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('NoPermission', 'You are not authorized'),
    QueryCashCoupons: new MockApiError('Forbidden.RAM', 'no permission'),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'no_permission')
  assert.equal(result.error.code, 'NoPermission')
  assert.deepEqual(result.attempts.map(attempt => attempt.ok), [false, false])
})

test('缺 bss:QueryPrice 权限：优先展示更具体的 SubAccountNoQueryPricePermission', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('NoPermission', 'denied'),
    QueryCashCoupons: new MockApiError('SubAccountNoQueryPricePermission', 'no query price permission'),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'no_permission')
  assert.equal(result.error.code, 'SubAccountNoQueryPricePermission')
})

test('账号级缺 QueryPrice 权限：归为 no_permission 并带上账号级错误码', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('AccountNoQueryPricePermission', 'account has no permission'),
    QueryCashCoupons: new MockApiError('AccountNoQueryPricePermission', 'account has no permission'),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'no_permission')
  assert.equal(result.error.code, 'AccountNoQueryPricePermission')
})

test('Key 无效时即使另一个接口报无权限，也优先报 Key 无效', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('InvalidAccessKeyId.NotFound', 'not found', { httpStatus: 404 }),
    QueryCashCoupons: new MockApiError('NoPermission', 'denied'),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'error')
  assert.equal(result.error.code, 'InvalidAccessKeyId.NotFound')
  assert.equal(result.error.httpStatus, 404)
})

test('接口报错但错误消息回显了 Secret：结果与诊断里都会被脱敏', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('SignatureDoesNotMatch', `bad signature for ${ID} with ${SECRET}`),
    QueryCashCoupons: new MockApiError('SignatureDoesNotMatch', `bad signature with ${SECRET}`),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'error')
  assert.ok(!result.error.message.includes(SECRET))
  assert.ok(!result.error.message.includes(ID))
  assert.ok(!JSON.stringify(result.attempts).includes(SECRET))
})

test('两个接口都成功但都为空 + 探针成功：empty 且 verified=true（真的没券）', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: cashBody([]),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'empty')
  assert.equal(result.source, 'DescribeCoupon')
  assert.deepEqual(result.coupons, [])
  assert.equal(result.emptyCheck.verified, true)
  assert.equal(result.emptyCheck.code, undefined)
  assert.deepEqual(api.calls.map(call => call.action), ['DescribeCoupon', 'QueryCashCoupons', 'QueryAccountBalance'])
  assert.equal(api.calls[2].version, '2017-12-14')
})

test('空列表 + 探针被拒（无权限）：empty 且 verified=false，并附带权限引导', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: cashBody([]),
    QueryAccountBalance: new MockApiError('NoPermission', 'denied'),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'empty')
  assert.equal(result.emptyCheck.verified, false)
  assert.equal(result.emptyCheck.code, 'NoPermission')
  assert.equal(result.emptyCheck.guide.kind, 'permission')
})

test('空列表 + 探针报 Throttling：无法确定（verified=null），不误判为权限不足', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: cashBody([]),
    QueryAccountBalance: new MockApiError('Throttling', 'slow down'),
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'empty')
  assert.equal(result.emptyCheck.verified, null)
  assert.equal(result.emptyCheck.code, 'Throttling')
  assert.equal(result.emptyCheck.guide, undefined)
})

test('DescribeCoupon 成功但为空、QueryCashCoupons 无权限：仍按 empty 三态，权限失败进诊断', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: new MockApiError('NoPermission', 'denied'),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'empty')
  assert.equal(result.source, 'DescribeCoupon')
  assert.equal(result.emptyCheck.verified, false)
  assert.equal(result.emptyCheck.code, 'NoPermission')
  assert.equal(result.emptyCheck.failedApi, 'QueryCashCoupons')
  assert.equal(result.emptyCheck.probeVerified, true)
  assert.equal(result.emptyCheck.guide.kind, 'permission')
  assert.deepEqual(result.attempts.map(attempt => attempt.ok), [true, false, true])
  assert.equal(result.attempts[1].error.code, 'NoPermission')
  assert.deepEqual(api.calls.map(call => call.action), ['DescribeCoupon', 'QueryCashCoupons', 'QueryAccountBalance'])
})

test('DescribeCoupon 无权限、QueryCashCoupons 成功但为空：仍按 empty 三态并指向被拒的券接口', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('NoPermission', 'denied'),
    QueryCashCoupons: cashBody([]),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'empty')
  assert.equal(result.source, 'QueryCashCoupons')
  assert.equal(result.emptyCheck.verified, false)
  assert.equal(result.emptyCheck.code, 'NoPermission')
  assert.equal(result.emptyCheck.failedApi, 'DescribeCoupon')
  assert.equal(result.emptyCheck.guide.kind, 'permission')
})

test('DescribeCoupon 成功为空、QueryCashCoupons 限流：empty 但 verified=null，不误报权限也不误报真的没券', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: new MockApiError('Throttling', 'slow down'),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const result = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(result.status, 'empty')
  assert.equal(result.emptyCheck.verified, null)
  assert.equal(result.emptyCheck.code, 'Throttling')
  assert.equal(result.emptyCheck.failedApi, 'QueryCashCoupons')
  assert.equal(result.emptyCheck.probeVerified, true)
  assert.equal(result.emptyCheck.guide, undefined)
})

test('多个失败时 pickPrimaryError 按根因优先级取舍', () => {
  const attempts = [
    { ok: false, action: 'QueryCashCoupons', error: { code: 'Throttling' } },
    { ok: false, action: 'DescribeCoupon', error: { code: 'InvalidAccessKeyId.NotFound' } },
  ]
  assert.equal(pickPrimaryError(attempts).action, 'DescribeCoupon')
  assert.equal(pickPrimaryError([{ ok: true }]), null)
})

test('测试连接：DescribeCoupon 成功 → ok，只调用一次，诊断含版本与掩码前缀', async () => {
  const api = mockApi({ DescribeCoupon: describeBody([describeItem()]) })
  const result = await verifyCredentials(ID, SECRET, api.fn, { version: '9.9.9' })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'DescribeCoupon')
  assert.equal(result.fallback, false)
  assert.equal(result.error, undefined)
  assert.equal(result.attempts.length, 1)
  assert.equal(api.calls[0].params.PageSize, 1)
  assert.match(result.diagnostics, /插件版本: 9\.9\.9/)
  assert.match(result.diagnostics, /LTAI5t…MnOp/)
  assert.ok(!result.diagnostics.includes(SECRET))
  assert.ok(!result.diagnostics.includes(ID))
})

test('测试连接：新接口失败、旧接口成功 → ok 且 fallback=true', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('NoPermission', 'denied'),
    QueryCashCoupons: cashBody([{ CashCouponNo: 'CASH12345678', NominalValue: '300', Balance: '120', Status: 'Available' }]),
  })
  const result = await verifyCredentials(ID, SECRET, api.fn, { version: '9.9.9' })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'QueryCashCoupons')
  assert.equal(result.fallback, true)
  assert.equal(result.attempts.length, 2)
  assert.equal(result.attempts[0].ok, false)
  assert.match(result.diagnostics, /DescribeCoupon\(2023-09-30\): 失败 NoPermission/)
  assert.match(result.diagnostics, /QueryCashCoupons\(2017-12-14\): 成功/)
})

test('测试连接：两个都失败 → ok=false，带错误与修复引导；诊断不泄露密钥', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('InvalidAccessKeyId.NotFound', `Specified access key ${ID} is not found`, { httpStatus: 404, requestId: 'REQ-404' }),
    QueryCashCoupons: new MockApiError('InvalidAccessKeyId.NotFound', 'not found', { httpStatus: 404, requestId: 'REQ-404' }),
  })
  const result = await verifyCredentials(ID, SECRET, api.fn, { version: '9.9.9' })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'InvalidAccessKeyId.NotFound')
  assert.equal(result.guide.kind, 'invalid_key')
  assert.ok(!result.diagnostics.includes(SECRET))
  assert.ok(!result.diagnostics.includes(ID))
  assert.match(result.diagnostics, /RequestId=REQ-404/)
  assert.match(result.diagnostics, /HTTP 404/)
})

test('测试连接与 overview 共用判定：DescribeCoupon 空、QueryCashCoupons 无权限 → 空列表三态，不保存也给出权限引导', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: new MockApiError('NoPermission', 'denied'),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const result = await verifyCredentials(ID, SECRET, api.fn, { version: '9.9.9' })
  assert.equal(result.ok, true)
  assert.equal(result.status, 'empty')
  assert.equal(result.outcome, 'empty')
  assert.equal(result.source, 'DescribeCoupon')
  assert.equal(result.fallback, false)
  assert.equal(result.emptyCheck.verified, false)
  assert.equal(result.emptyCheck.code, 'NoPermission')
  assert.equal(result.emptyCheck.failedApi, 'QueryCashCoupons')
  assert.equal(result.guide.kind, 'permission')
  assert.equal(result.attempts.length, 3)
  assert.equal(api.calls[0].params.PageSize, 1)
  assert.match(result.diagnostics, /QueryCashCoupons\(2017-12-14\): 失败 NoPermission/)
  assert.match(result.diagnostics, /空列表校验: 券接口 QueryCashCoupons 被拒绝（NoPermission）/)
})

test('测试连接：两个券接口都成功为空 + 探针成功 → ok 且 empty/verified=true', async () => {
  const api = mockApi({
    DescribeCoupon: describeBody([]),
    QueryCashCoupons: cashBody([]),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const result = await verifyCredentials(ID, SECRET, api.fn, { version: '9.9.9' })
  assert.equal(result.ok, true)
  assert.equal(result.status, 'empty')
  assert.equal(result.emptyCheck.verified, true)
  assert.equal(result.guide, undefined)
  assert.equal(result.attempts.length, 3)
  assert.match(result.diagnostics, /空列表校验: QueryAccountBalance 探针调用成功/)
})

test('toErrorInfo 先脱敏再截断：跨越 300 字符边界的 Secret 前缀不会泄漏', () => {
  const error = new MockApiError('Throttling', `${'x'.repeat(296)}${SECRET} tail`)
  const info = toErrorInfo(error, 'DescribeCoupon', { accessKeyId: ID, accessKeySecret: SECRET })
  assert.equal(info.code, 'Throttling')
  assert.equal(info.api, 'DescribeCoupon')
  assert.equal(info.message.length, 300)
  assert.ok(!info.message.includes(SECRET.slice(0, 8)), '截断后不应残留 Secret 前缀')
  assert.ok(info.message.startsWith(`${'x'.repeat(296)}[red`), '应先替换成 [redacted] 再截断')
})

test('查询与测试连接的失败出口：跨边界的新旧密钥都不会留下前缀', async () => {
  const api = mockApi({
    DescribeCoupon: new MockApiError('Throttling', `${'a'.repeat(292)}${SECRET} tail`),
    QueryCashCoupons: new MockApiError('Throttling', `${'b'.repeat(292)}${ID} tail`),
    QueryAccountBalance: { Code: 'Success', Data: { AvailableBalance: '0.00' } },
  })
  const overview = await queryCoupons(ID, SECRET, api.fn)
  assert.equal(overview.status, 'error')
  assert.equal(overview.error.message.length <= 300, true)
  const serialized = JSON.stringify(overview)
  assert.ok(!serialized.includes(SECRET.slice(0, 8)), '汇总错误/诊断不应包含 Secret 前缀')
  assert.ok(!serialized.includes(ID.slice(0, 10)), '汇总错误/诊断不应包含截断后的 AccessKey ID 前缀')

  const api2 = mockApi({
    DescribeCoupon: new MockApiError('Throttling', `${'c'.repeat(292)}${SECRET}`),
    QueryCashCoupons: new MockApiError('Throttling', `${'d'.repeat(292)}${ID}`),
  })
  const verify = await verifyCredentials(ID, SECRET, api2.fn, { version: '9.9.9' })
  assert.equal(verify.ok, false)
  const verifyText = JSON.stringify(verify)
  assert.ok(!verifyText.includes(SECRET.slice(0, 8)))
  assert.ok(!verifyText.includes(ID.slice(0, 10)))
})
