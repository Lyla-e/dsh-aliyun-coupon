import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ERROR_KINDS,
  QUERY_PRICE_POLICY_JSON,
  QUERY_PRICE_POLICY_NAME,
  buildDiagnostics,
  buildGuide,
  classifyApiError,
  guideFor,
  maskAccessKeyId,
  redactSensitive,
} from '../lib/diagnose.js'

test('错误码 → 类别映射覆盖需求要求的每一类', () => {
  const cases = [
    ['InvalidAccessKeyId.NotFound', 'invalid_key'],
    ['InvalidAccessKeyId.Inactive', 'invalid_key'],
    ['Forbidden.AccessKeyDisabled', 'invalid_key'],
    ['SignatureDoesNotMatch', 'bad_signature'],
    ['InvalidTimeStamp.Expired', 'clock_skew'],
    ['RequestTimeTooSkewed', 'clock_skew'],
    ['NoPermission', 'permission'],
    ['Forbidden', 'permission'],
    ['Forbidden.RAM', 'permission'],
    ['NotAuthorized', 'permission'],
    ['AccessDenied', 'permission'],
    ['NoPermission.AccessKey', 'permission'],
    ['Throttling', 'throttled'],
    ['Throttling.User', 'throttled'],
    ['SubAccountNoQueryPricePermission', 'query_price'],
    ['AccountNoQueryPricePermission', 'query_price_account'],
    ['InvalidApi.NotFound', 'not_activated'],
    ['NotOpen', 'not_activated'],
    ['NotApplicable', 'not_applicable'],
    ['NetworkError', 'network'],
    ['TimeoutError', 'network'],
    ['InternalError', 'upstream'],
    ['ServiceUnavailable', 'upstream'],
  ]
  for (const [code, expected] of cases) {
    assert.equal(classifyApiError({ code, message: '' }), expected, code)
  }
})

test('未知错误、仅凭 HTTP 状态与消息的兜底', () => {
  assert.equal(classifyApiError({ code: 'SomethingNew', message: 'boom' }), 'unknown')
  assert.equal(classifyApiError({ code: 'SomethingNew', message: 'boom', httpStatus: 502 }), 'upstream')
  assert.equal(classifyApiError({ code: '', message: '' }), 'unknown')
  assert.equal(classifyApiError(null), 'unknown')
  assert.equal(classifyApiError({ code: 'BssError', message: 'The account has not activated the service.' }), 'not_activated')
  assert.equal(classifyApiError({ code: 'UnknownError', message: 'x' }), 'unknown')
  assert.equal(classifyApiError({ code: 'ResponseTooLarge', message: '响应超限' }), 'upstream')
})

test('时钟偏差：两个错误码都归到 clock_skew，引导提示校准本机时间', () => {
  for (const code of ['InvalidTimeStamp.Expired', 'RequestTimeTooSkewed']) {
    const guide = buildGuide({ code, message: code, httpStatus: 400 })
    assert.equal(guide.kind, 'clock_skew')
    assert.match(guide.zh.title + guide.zh.what, /时间|时钟/)
    assert.match(guide.zh.steps.join(' '), /自动设置时间|同步/)
    assert.match(guide.en.steps.join(' '), /automatic time|sync/i)
  }
})

test('无 Code 的 HTTP 状态兜底：401/403 → permission，5xx → upstream（含合成的 HttpError）', () => {
  for (const httpStatus of [401, 403]) {
    assert.equal(classifyApiError({ httpStatus, message: 'gateway denied' }), 'permission', `无 Code ${httpStatus}`)
    assert.equal(classifyApiError({ code: '', httpStatus }), 'permission', `空 Code ${httpStatus}`)
    assert.equal(classifyApiError({ code: 'HttpError', httpStatus }), 'permission', `HttpError ${httpStatus}`)
  }
  for (const httpStatus of [500, 502, 503, 504]) {
    assert.equal(classifyApiError({ httpStatus, message: 'gateway error' }), 'upstream', `无 Code ${httpStatus}`)
    assert.equal(classifyApiError({ code: 'HttpError', httpStatus }), 'upstream', `HttpError ${httpStatus}`)
  }
  // 明确的业务错误码优先于状态码：403 的签名错误仍然是 bad_signature，而不是权限不足。
  assert.equal(classifyApiError({ code: 'SignatureDoesNotMatch', httpStatus: 403 }), 'bad_signature')
})

test('每个类别都有中英文引导：标题、发生了什么、步骤、直达链接', () => {
  for (const kind of ERROR_KINDS) {
    const guide = guideFor(kind)
    assert.equal(guide.kind, kind)
    for (const lang of ['zh', 'en']) {
      const entry = guide[lang]
      assert.ok(entry.title && entry.title.trim(), `${kind}.${lang}.title`)
      assert.ok(entry.what && entry.what.trim(), `${kind}.${lang}.what`)
      assert.ok(Array.isArray(entry.steps) && entry.steps.length > 0, `${kind}.${lang}.steps`)
      assert.ok(entry.steps.every(step => typeof step === 'string' && step.trim()), `${kind}.${lang}.steps content`)
      assert.ok(Array.isArray(entry.links) && entry.links.length > 0, `${kind}.${lang}.links`)
      for (const link of entry.links) {
        assert.match(link.url, /^https:\/\//, `${kind} link url`)
        assert.ok(link.label && link.label.zh && link.label.en, `${kind} link label`)
      }
    }
  }
  assert.equal(guideFor('something-else').kind, 'unknown')
})

test('修复引导里的直达链接指向正确的控制台', () => {
  const urlsOf = kind => guideFor(kind).zh.links.map(link => link.url)
  assert.ok(urlsOf('invalid_key').includes('https://ram.console.aliyun.com/users'))
  assert.ok(urlsOf('permission').includes('https://ram.console.aliyun.com/users'))
  assert.ok(urlsOf('query_price').includes('https://ram.console.aliyun.com/users'))
  assert.ok(urlsOf('throttled').includes('https://usercenter2.aliyun.com/coupons'))
  assert.ok(urlsOf('network').includes('https://www.aliyun.com'))
})

test('query_price 引导附带可复制的自定义策略 JSON，只含 bss:QueryPrice', () => {
  const guide = guideFor('query_price')
  assert.equal(guide.zh.copyPolicy, QUERY_PRICE_POLICY_JSON)
  assert.equal(guide.en.copyPolicy, QUERY_PRICE_POLICY_JSON)
  const policy = JSON.parse(QUERY_PRICE_POLICY_JSON)
  assert.deepEqual(policy.Statement[0].Action, ['bss:QueryPrice'])
  assert.equal(policy.Statement[0].Effect, 'Allow')
  assert.equal(policy.Statement[0].Resource, '*')
  assert.ok(QUERY_PRICE_POLICY_NAME.startsWith('dsh-aliyun-coupon-'))
  const parseInfo = guideFor('permission')
  assert.equal(parseInfo.zh.copyPolicy, undefined)
})

test('buildGuide 与 classifyApiError 的结果一致', () => {
  assert.equal(buildGuide({ code: 'InvalidAccessKeyId.NotFound', message: '' }).kind, 'invalid_key')
  assert.equal(buildGuide({ code: 'Throttling', message: '' }).kind, 'throttled')
  assert.equal(buildGuide({ code: 'NoPermission', message: '' }).kind, 'permission')
})

test('AccessKey ID 掩码只保留前缀和后四位', () => {
  assert.equal(maskAccessKeyId('LTAI5tAbCdEfGhIjKlMnOp'), 'LTAI5t…MnOp')
  assert.equal(maskAccessKeyId('short'), 'sh…')
  assert.equal(maskAccessKeyId(''), null)
  assert.equal(maskAccessKeyId(null), null)
  assert.equal(maskAccessKeyId('  LTAI5tAbCdEfGhIjKlMnOp  '), 'LTAI5t…MnOp')
})

test('redactSensitive 替换 Secret 和完整 ID，不动无关文本', () => {
  const secret = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123'
  const id = 'LTAI5tAbCdEfGhIjKlMnOp'
  const text = `key=${secret} id=${id} ok`
  const out = redactSensitive(text, { accessKeyId: id, accessKeySecret: secret })
  assert.ok(!out.includes(secret))
  assert.ok(!out.includes(id))
  assert.ok(out.includes('[redacted]'))
  assert.ok(out.includes('LTAI5t…MnOp(已脱敏)'))
  assert.equal(redactSensitive('nothing secret here', { accessKeyId: id, accessKeySecret: secret }), 'nothing secret here')
  // 短于 8 位的值不参与替换，避免误伤普通文字
  assert.equal(redactSensitive('abcd', { accessKeyId: 'abcd', accessKeySecret: 'abcd' }), 'abcd')
})

test('诊断信息包含版本、接口尝试、错误码、脱敏前缀，且绝不包含 Secret 或完整 ID', () => {
  const secret = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123'
  const id = 'LTAI5tAbCdEfGhIjKlMnOp'
  const attempts = [
    { action: 'DescribeCoupon', version: '2023-09-30', ok: false, error: { code: 'InvalidAccessKeyId.NotFound', message: `Specified access key ${id} is not found; secret=${secret}`, httpStatus: 404, requestId: 'REQ-1' } },
    { action: 'QueryCashCoupons', version: '2017-12-14', ok: false, error: { code: 'InvalidAccessKeyId.NotFound', message: 'not found', httpStatus: 404, requestId: 'REQ-2' } },
  ]
  const diagnostics = buildDiagnostics({
    version: '0.2.0',
    generatedAt: '2026-12-25T04:00:00.000Z',
    accessKeyId: id,
    secrets: { accessKeySecret: secret },
    attempts,
    error: attempts[0].error,
  })
  assert.match(diagnostics, /插件版本: 0\.2\.0/)
  assert.match(diagnostics, /生成时间: 2026-12-25T04:00:00\.000Z/)
  assert.match(diagnostics, /LTAI5t…MnOp/)
  assert.match(diagnostics, /DescribeCoupon\(2023-09-30\): 失败 InvalidAccessKeyId\.NotFound（HTTP 404） RequestId=REQ-1/)
  assert.match(diagnostics, /QueryCashCoupons\(2017-12-14\): 失败/)
  assert.match(diagnostics, /最终错误: InvalidAccessKeyId\.NotFound/)
  assert.ok(!diagnostics.includes(secret), '不得包含 Secret')
  assert.ok(!diagnostics.includes(id), '不得包含完整 AccessKey ID')
  assert.ok(!diagnostics.includes(secret.slice(0, 12)), '不得包含 Secret 片段')
})

test('诊断信息：成功条目、未配置、空列表探针三种状态', () => {
  const withSuccess = buildDiagnostics({
    version: '0.2.0',
    accessKeyId: 'LTAI5tAbCdEfGhIjKlMnOp',
    attempts: [
      { action: 'DescribeCoupon', version: '2023-09-30', ok: true, count: 0 },
      { action: 'QueryCashCoupons', version: '2017-12-14', ok: true, count: 0 },
      { action: 'QueryAccountBalance', version: '2017-12-14', ok: true },
    ],
    emptyCheck: { probe: 'QueryAccountBalance', verified: true },
  })
  assert.match(withSuccess, /DescribeCoupon\(2023-09-30\): 成功（返回 0 条）/)
  assert.match(withSuccess, /QueryAccountBalance\(2017-12-14\): 成功/)
  assert.match(withSuccess, /空列表校验: QueryAccountBalance 探针调用成功/)
  assert.match(withSuccess, /最终错误: 无/)

  const denied = buildDiagnostics({
    version: '0.2.0',
    attempts: [{ action: 'DescribeCoupon', version: '2023-09-30', ok: true, count: 0 }, { action: 'QueryCashCoupons', version: '2017-12-14', ok: true, count: 0 }, { action: 'QueryAccountBalance', version: '2017-12-14', ok: false, error: { code: 'NoPermission' } }],
    emptyCheck: { probe: 'QueryAccountBalance', verified: false, code: 'NoPermission' },
  })
  assert.match(denied, /探针被拒绝（NoPermission）/)

  const unconfigured = buildDiagnostics({ version: '0.2.0' })
  assert.match(unconfigured, /AccessKey ID 前缀: （未配置）/)
  assert.match(unconfigured, /- （无）/)
})

test('诊断信息：券接口空/失败混合时保留失败尝试并区分被拒来源', () => {
  const denied = buildDiagnostics({
    version: '0.2.2',
    accessKeyId: 'LTAI5tAbCdEfGhIjKlMnOp',
    attempts: [
      { action: 'DescribeCoupon', version: '2023-09-30', ok: true, count: 0 },
      { action: 'QueryCashCoupons', version: '2017-12-14', ok: false, error: { code: 'Forbidden.RAM', httpStatus: 403, requestId: 'REQ-PERM' } },
      { action: 'QueryAccountBalance', version: '2017-12-14', ok: true },
    ],
    emptyCheck: { probe: 'QueryAccountBalance', verified: false, code: 'Forbidden.RAM', failedApi: 'QueryCashCoupons', probeVerified: true },
  })
  assert.match(denied, /QueryCashCoupons\(2017-12-14\): 失败 Forbidden\.RAM（HTTP 403） RequestId=REQ-PERM/)
  assert.match(denied, /空列表校验: 券接口 QueryCashCoupons 被拒绝（Forbidden\.RAM）/)
  assert.match(denied, /QueryAccountBalance 探针调用成功/)

  const unknown = buildDiagnostics({
    attempts: [
      { action: 'DescribeCoupon', version: '2023-09-30', ok: true, count: 0 },
      { action: 'QueryCashCoupons', version: '2017-12-14', ok: false, error: { code: 'Throttling' } },
      { action: 'QueryAccountBalance', version: '2017-12-14', ok: true },
    ],
    emptyCheck: { probe: 'QueryAccountBalance', verified: null, code: 'Throttling', failedApi: 'QueryCashCoupons', probeVerified: true },
  })
  assert.match(unknown, /券接口 QueryCashCoupons 失败（Throttling）/)
  assert.match(unknown, /无法确认是否真的没有券/)
})
