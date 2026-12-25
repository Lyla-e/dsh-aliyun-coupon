import test from 'node:test'
import assert from 'node:assert/strict'
import { fieldsByCode, validateCredentials } from '../lib/validate.js'

const ID = 'LTAI5tAbCdEfGhIjKlMnOp'
const SECRET = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123'

test('合法的一对 RAM AccessKey 通过校验，并被去掉首尾空格', () => {
  const result = validateCredentials({ accessKeyId: `  ${ID}\n`, accessKeySecret: `\t${SECRET} ` })
  assert.equal(result.ok, true)
  assert.deepEqual(result.fields, [])
  assert.deepEqual(result.normalized, { accessKeyId: ID, accessKeySecret: SECRET })
})

test('空值：分别报 missingId / missingSecret', () => {
  const result = validateCredentials({})
  assert.equal(result.ok, false)
  assert.deepEqual(fieldsByCode(result.fields), { accessKeyId: 'missingId', accessKeySecret: 'missingSecret' })
})

test('百炼 sk- Key 填进 ID 栏会被识别出来', () => {
  const result = validateCredentials({ accessKeyId: 'sk-1234567890abcdef1234567890abcdef', accessKeySecret: SECRET })
  assert.equal(result.ok, false)
  assert.deepEqual(result.fields, [{ field: 'accessKeyId', code: 'looksLikeBailianKey' }])
})

test('百炼 sk- Key 填进 Secret 栏也会被识别', () => {
  const result = validateCredentials({ accessKeyId: ID, accessKeySecret: 'sk-1234567890abcdef1234567890abcdef' })
  assert.equal(result.ok, false)
  assert.deepEqual(result.fields, [{ field: 'accessKeySecret', code: 'looksLikeBailianKey' }])
})

test('非 LTAI 开头（例如把 Secret 填进 ID 栏）报 badIdPrefix', () => {
  const result = validateCredentials({ accessKeyId: SECRET, accessKeySecret: SECRET })
  assert.equal(result.ok, false)
  assert.deepEqual(result.fields, [{ field: 'accessKeyId', code: 'badIdPrefix' }])
})

test('LTAI 开头但长度不对或含非法字符报 badIdFormat', () => {
  assert.equal(fieldsByCode(validateCredentials({ accessKeyId: 'LTAI123', accessKeySecret: SECRET }).fields).accessKeyId, 'badIdFormat')
  assert.equal(fieldsByCode(validateCredentials({ accessKeyId: 'LTAI5tAbCd-fGhIjKlMnOp', accessKeySecret: SECRET }).fields).accessKeyId, 'badIdFormat')
})

test('STS 临时凭证（STS. 开头）明确拒绝', () => {
  const result = validateCredentials({ accessKeyId: 'STS.nUabcdefghijklmnopqrstuvwxyz', accessKeySecret: SECRET })
  assert.equal(result.ok, false)
  assert.deepEqual(result.fields, [{ field: 'accessKeyId', code: 'stsKey' }])
})

test('Secret 含空白、太短或含非字母数字都报 badSecretFormat', () => {
  for (const bad of ['has space inside secret', 'short', 'AbCdEfGhIjKlMnOpQrStUv-1234', 'x'.repeat(65)]) {
    const result = validateCredentials({ accessKeyId: ID, accessKeySecret: bad })
    assert.equal(result.ok, false, bad)
    assert.deepEqual(result.fields, [{ field: 'accessKeySecret', code: 'badSecretFormat' }], bad)
  }
})

test('两栏同时出错时两条错误都返回', () => {
  const result = validateCredentials({ accessKeyId: 'not-an-ak', accessKeySecret: 'bad' })
  assert.equal(result.ok, false)
  assert.deepEqual(fieldsByCode(result.fields), { accessKeyId: 'badIdPrefix', accessKeySecret: 'badSecretFormat' })
})
