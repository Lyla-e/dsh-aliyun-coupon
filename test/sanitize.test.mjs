/**
 * 错误出口的统一脱敏回归：所有 InternalError / CredentialWriteFailed 等都要先完整脱敏、再截断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeError } from '../index.js'

// 占位夹具：分段拼接，避免被密钥扫描误判。
const ID = ['LTAI', '5t', 'Test', 'Only', '00000000'].join('')
const SECRET = ['Test', 'Only', 'NotReal', '0000000000000000'].join('')
const OLD_ID = ['LTAI', '5t', 'Test', 'Only', '11111111'].join('')
const OLD_SECRET = ['Test', 'Only', 'NotReal', '1111111111111111'].join('')

test('sanitizeError：先脱敏再截断，跨 300 字符边界的新密钥不泄漏前缀', () => {
  const out = sanitizeError({ code: 'InternalError', message: `${'x'.repeat(296)}${SECRET} tail` }, ID, SECRET)
  assert.equal(out.code, 'InternalError')
  assert.equal(out.message.length, 300)
  assert.ok(!out.message.includes(SECRET.slice(0, 8)))
  assert.ok(out.message.startsWith(`${'x'.repeat(296)}[red`))
})

test('sanitizeError：新旧密钥都先完整替换，再截断', () => {
  const raw = `${'y'.repeat(280)}${OLD_ID}/${OLD_SECRET}/${ID}/${SECRET}`
  const out = sanitizeError({ code: 'CredentialWriteFailed', message: raw }, ID, SECRET, { accessKeyId: OLD_ID, accessKeySecret: OLD_SECRET })
  assert.equal(out.code, 'CredentialWriteFailed')
  assert.ok(out.message.length <= 300)
  for (const fragment of [OLD_ID.slice(0, 10), OLD_SECRET.slice(0, 8), ID.slice(0, 10), SECRET.slice(0, 8)]) {
    assert.ok(!out.message.includes(fragment), `不应残留 ${fragment} 片段`)
  }
})

test('sanitizeError：兼容字符串/Error，保留结构化的状态码、RequestId、api 与 code', () => {
  const fromString = sanitizeError(`boom ${SECRET}`, ID, SECRET)
  assert.equal(fromString.code, 'UnknownError')
  assert.ok(!fromString.message.includes(SECRET))

  const fromError = sanitizeError(Object.assign(new Error(`failed ${ID} ${SECRET}`), {
    code: 'InternalError', httpStatus: 500, requestId: 'REQ-1', api: 'DescribeCoupon',
  }), ID, SECRET)
  assert.deepEqual(fromError, {
    code: 'InternalError',
    message: 'failed LTAI5t…0000(已脱敏) [redacted]',
    httpStatus: 500,
    requestId: 'REQ-1',
    api: 'DescribeCoupon',
  })
})
