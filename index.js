/**
 * dsh-aliyun-coupon — 宿主端。
 *
 * 用只读 RAM AccessKey 调阿里云 BSS OpenAPI（费用中心），把代金券/抵用券的
 * 剩余余额提供给本机 Web 页面。AccessKey 只保存在宿主进程的凭据存储里，
 * 浏览器只能拿到掩码后的 AccessKeyId 和余额数字。
 */
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { buildDiagnostics, buildGuide, classifyApiError, errorCode, isPermissionKind, maskAccessKeyId, redactSensitive } from './lib/diagnose.js'
import { queryCoupons, summarize, verifyCredentials } from './lib/query.js'
import { validateCredentials } from './lib/validate.js'

const API_HOST = 'business.aliyuncs.com'
const CREDENTIAL_ID = 'ALIYUN_ACCESS_KEY_ID'
const CREDENTIAL_SECRET = 'ALIYUN_ACCESS_KEY_SECRET'
const ROUTE_PREFIX = '/api/dsh-aliyun-coupon'
const CACHE_TTL_MS = 60_000
/** 强制刷新（?refresh=1）的最小间隔：期间重复点击直接返回上一次结果，不打上游。 */
export const REFRESH_MIN_INTERVAL_MS = 5_000
/** 单次阿里云响应最多读取 2 MiB：正常 JSON 远小于此值，超限按上游故障处理。 */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const PLUGIN_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

export const inject = ['webServer', 'credentials']

class ApiError extends Error {
  constructor(code, message, info = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    if (Number.isInteger(info.httpStatus)) this.httpStatus = info.httpStatus
    if (info.requestId) this.requestId = String(info.requestId)
    if (info.api) this.api = info.api
  }
}

function fail(code, message, info) {
  return new ApiError(code, message, info)
}

/** RFC 3986 编码，阿里云 RPC 签名要求。 */
function percentEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** 阿里云 RPC 签名 Version 1.0（HMAC-SHA1）。 */
function signQuery(params, accessKeySecret) {
  const canonical = Object.keys(params)
    .sort()
    .map(key => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join('&')
  const stringToSign = `GET&${percentEncode('/')}&${percentEncode(canonical)}`
  const signature = crypto.createHmac('sha1', `${accessKeySecret}&`).update(stringToSign).digest('base64')
  return `${canonical}&Signature=${percentEncode(signature)}`
}

/**
 * 读取响应体并设大小上限：先看 Content-Length，再在流式读取时按实际字节数累计。
 * 不依赖 response.text() 把超大响应整体读进内存。
 */
async function readResponseText(response, action) {
  const tooLarge = () => fail('ResponseTooLarge', `阿里云响应超过 ${MAX_RESPONSE_BYTES} 字节上限`, { httpStatus: response.status, api: action })
  const declared = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    try { await response.body?.cancel?.() } catch {}
    throw tooLarge()
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) throw tooLarge()
    return text
  }
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > MAX_RESPONSE_BYTES) {
        try { await reader.cancel() } catch {}
        throw tooLarge()
      }
      chunks.push(Buffer.from(value))
    }
  } catch (error) {
    if (error?.code === 'ResponseTooLarge') throw error
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    throw fail(timeout ? 'TimeoutError' : 'NetworkError', `读取阿里云响应失败 ${API_HOST}：${error?.message || error}`, { httpStatus: response.status, api: action })
  } finally {
    try { reader.releaseLock() } catch {}
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

/** 只向 business.aliyuncs.com 发起签名后的只读 GET；把阿里云的 Code/RequestId/HTTP 状态带回来。 */
async function callApi(action, version, params, accessKeyId, accessKeySecret) {
  const all = {
    ...params,
    AccessKeyId: accessKeyId,
    Action: action,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: crypto.randomUUID(),
    SignatureVersion: '1.0',
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    Version: version,
  }
  const url = `https://${API_HOST}/?${signQuery(all, accessKeySecret)}`
  let response
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' })
  } catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    throw fail(timeout ? 'TimeoutError' : 'NetworkError', `无法连接阿里云 ${API_HOST}：${error?.message || error}`, { api: action })
  }
  const text = await readResponseText(response, action)
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw fail('BadResponse', `阿里云返回了非 JSON 响应（HTTP ${response.status}）`, { httpStatus: response.status, api: action })
  }
  if (body && typeof body.Code === 'string' && body.Code !== 'Success') {
    throw fail(body.Code, body.Message || body.Code, { httpStatus: response.status, requestId: body.RequestId, api: action })
  }
  if (!response.ok) throw fail('HttpError', `阿里云返回 HTTP ${response.status}`, { httpStatus: response.status, requestId: body?.RequestId, api: action })
  return body
}

async function resolveStored(ctx, ref) {
  try {
    const hit = await ctx.credentials.resolve(ref)
    return hit && typeof hit.value === 'string' ? hit.value.trim() : ''
  } catch {
    return ''
  }
}

/**
 * 读取一对 AccessKey。ID 与 Secret 必须来自同一来源：本机凭据存储优先（两个槽都非空），
 * 否则仅当两个环境变量都非空时整对使用环境变量；绝不把存储里的 ID 和环境里的 Secret 拼在一起。
 */
async function readCredentialPair(ctx) {
  const storedId = await resolveStored(ctx, CREDENTIAL_ID)
  const storedSecret = await resolveStored(ctx, CREDENTIAL_SECRET)
  if (storedId && storedSecret) {
    return { accessKeyId: storedId, accessKeySecret: storedSecret, credentialSource: 'store' }
  }
  const envId = typeof process.env[CREDENTIAL_ID] === 'string' ? process.env[CREDENTIAL_ID].trim() : ''
  const envSecret = typeof process.env[CREDENTIAL_SECRET] === 'string' ? process.env[CREDENTIAL_SECRET].trim() : ''
  if (envId && envSecret) {
    return { accessKeyId: envId, accessKeySecret: envSecret, credentialSource: 'env' }
  }
  return null
}

async function readStoredCredential(ctx, ref) {
  try {
    const hit = await ctx.credentials.resolve(ref)
    return { ok: true, value: hit && typeof hit.value === 'string' ? hit.value.trim() : '' }
  } catch (error) {
    return { ok: false, error }
  }
}

/** 把单个凭据槽恢复到写入前的状态（旧值为空则删除），返回是否成功。 */
async function restoreCredential(ctx, ref, oldValue) {
  try {
    if (oldValue) await ctx.credentials.set(ref, oldValue)
    else await ctx.credentials.unset(ref)
    return true
  } catch {
    return false
  }
}

/**
 * 所有对外错误出口的唯一脱敏入口：先把完整消息里的新旧密钥全部替换掉，再截断，
 * 避免密钥恰好跨过截断边界时留下前缀。支持 Error、普通对象和字符串。
 */
export function sanitizeError(error, accessKeyId, accessKeySecret, previous = null) {
  const source = error && typeof error === 'object' ? error : { message: String(error ?? '') }
  let raw = String(source.message ?? '')
  if (previous && (previous.accessKeyId || previous.accessKeySecret)) raw = redactSensitive(raw, previous)
  const out = {
    code: errorCode(source),
    message: redactSensitive(raw, { accessKeyId, accessKeySecret }).slice(0, 300),
  }
  if (Number.isInteger(source.httpStatus)) out.httpStatus = source.httpStatus
  if (source.requestId) out.requestId = source.requestId
  if (source.api) out.api = source.api
  return out
}

function credentialOperationError(code, error, accessKeyId, accessKeySecret, previous) {
  return sanitizeError({ code, message: String(error?.message || error || code) }, accessKeyId, accessKeySecret, previous)
}

function internalError(error, accessKeyId = '', accessKeySecret = '', previous = null) {
  return sanitizeError({ code: 'InternalError', message: String(error?.message || error || 'InternalError') }, accessKeyId, accessKeySecret, previous)
}

function failurePayload({ accessKeyId, accessKeySecret, credentialSource, maskedAccessKeyId, error, attempts, outcome, fetchedAt, source = null, emptyCheck = null }) {
  const safeError = sanitizeError(error, accessKeyId, accessKeySecret)
  const safeAttempts = (attempts || []).map(attempt => attempt.ok ? attempt : { ...attempt, error: sanitizeError(attempt.error, accessKeyId, accessKeySecret) })
  const diagnostics = buildDiagnostics({
    version: PLUGIN_VERSION,
    generatedAt: fetchedAt,
    accessKeyId,
    secrets: { accessKeyId, accessKeySecret },
    attempts: safeAttempts,
    error: safeError,
    source,
    emptyCheck,
  })
  return { ok: false, configured: true, outcome: outcome || 'error', credentialSource, maskedAccessKeyId, fetchedAt, error: safeError, guide: buildGuide(safeError), diagnostics }
}

function credentialFingerprint(accessKeyId, accessKeySecret) {
  return crypto.createHash('sha256').update(`${accessKeyId}\0${accessKeySecret}`).digest('hex')
}

function invalidateOverviewState(state) {
  state.cache = null
  state.cacheKey = null
  state.lastPayload = null
  state.lastPayloadKey = null
  state.lastRefreshAt = 0
  state.inflight = null
  state.credentialKey = null
  state.generation += 1
}

async function buildOverview(ctx, state, force) {
  const pair = await readCredentialPair(ctx)
  const accessKeyId = pair?.accessKeyId || ''
  const accessKeySecret = pair?.accessKeySecret || ''
  const credentialSource = pair?.credentialSource || null
  const maskedAccessKeyId = maskAccessKeyId(accessKeyId)
  if (!accessKeyId || !accessKeySecret) {
    return { ok: true, configured: false, outcome: 'unconfigured', credentialSource: null, maskedAccessKeyId: null, fetchedAt: new Date().toISOString() }
  }
  const now = Date.now()
  // 缓存键 = 掩码 ID + 凭据指纹：环境变量里的凭据被外部换掉时，下一次 overview 立即失效。
  const cacheKey = `${maskedAccessKeyId}:${credentialFingerprint(accessKeyId, accessKeySecret)}`
  if (state.credentialKey !== cacheKey) {
    invalidateOverviewState(state)
    state.credentialKey = cacheKey
  }
  if (!force && state.cache && state.cacheKey === cacheKey && now - state.cacheAt < CACHE_TTL_MS) {
    return { ...state.cache, cached: true }
  }
  if (state.inflight && state.inflight.key === cacheKey) return state.inflight.promise

  // refresh=1 是用户手势，不是绕过限流的后门：间隔内的重复刷新直接复用上一次结果。
  const sinceRefresh = now - state.lastRefreshAt
  if (force && state.lastRefreshAt > 0 && sinceRefresh < REFRESH_MIN_INTERVAL_MS && state.lastPayload && state.lastPayloadKey === cacheKey) {
    return {
      ...state.lastPayload,
      cached: true,
      refreshThrottled: true,
      retryAfterMs: REFRESH_MIN_INTERVAL_MS - sinceRefresh,
    }
  }

  state.lastRefreshAt = now
  const generation = state.generation
  let entry
  const promise = (async () => {
    try {
      const result = await queryCoupons(accessKeyId, accessKeySecret, callApi)
      const fetchedAt = new Date().toISOString()
      let payload

      if (result.status === 'ok') {
        const coupons = result.coupons.sort((a, b) => {
          const rank = item => (item.status === 'available' ? 0 : item.status === 'expired' ? 1 : 2)
          return rank(a) - rank(b) || Number(b.remaining) - Number(a.remaining)
        })
        payload = {
          ok: true,
          configured: true,
          outcome: 'coupons',
          credentialSource,
          maskedAccessKeyId,
          source: result.source,
          fetchedAt,
          cached: false,
          summary: summarize(coupons),
          coupons,
          pagination: result.pagination || null,
        }
      } else if (result.status === 'empty') {
        payload = {
          ok: true,
          configured: true,
          outcome: 'empty',
          credentialSource,
          maskedAccessKeyId,
          source: result.source,
          fetchedAt,
          cached: false,
          summary: summarize([]),
          coupons: [],
          emptyCheck: result.emptyCheck || null,
          diagnostics: buildDiagnostics({
            version: PLUGIN_VERSION,
            generatedAt: fetchedAt,
            accessKeyId,
            secrets: { accessKeyId, accessKeySecret },
            attempts: result.attempts,
            error: null,
            source: result.source,
            emptyCheck: result.emptyCheck || null,
          }),
        }
      } else {
        // 失败不写缓存：用户改完权限后点「重试」应立即生效。
        payload = failurePayload({
          accessKeyId,
          accessKeySecret,
          credentialSource,
          maskedAccessKeyId,
          error: result.error,
          attempts: result.attempts,
          outcome: result.status === 'no_permission' ? 'no_permission' : 'error',
          fetchedAt,
        })
      }

      // 凭据在查询途中被保存/删除时，旧查询结果不能回填到新凭据的状态里。
      if (state.generation === generation) {
        if (result.status === 'ok' || result.status === 'empty') {
          state.cache = payload
          state.cacheAt = now
          state.cacheKey = cacheKey
        }
        state.lastPayload = payload
        state.lastPayloadKey = cacheKey
      }
      return payload
    } finally {
      if (state.inflight === entry) state.inflight = null
    }
  })()
  entry = { key: cacheKey, promise }
  state.inflight = entry
  return promise
}

function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

function hostnameOf(hostHeader) {
  const text = String(hostHeader || '').trim()
  if (!text) return ''
  if (text.startsWith('[')) return text.slice(1, text.indexOf(']'))
  return text.split(':')[0]
}

function isLoopbackName(name) {
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name) || name === 'localhost' || name === '::1' || name === '[::1]'
}

/** 只接受本机来源：拒绝任何经代理转发或跨站发起的请求。 */
function trustedRequest(req) {
  const remote = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '')
  if (remote && !(remote === '::1' || remote.startsWith('127.'))) return false
  if (req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) return false
  if (!isLoopbackName(hostnameOf(req.headers.host))) return false
  const origin = req.headers.origin
  if (origin) {
    try {
      if (!isLoopbackName(new URL(origin).hostname)) return false
    } catch {
      return false
    }
  }
  return true
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(fail('BodyTooLarge', '请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readJsonBody(req, res) {
  try {
    return { ok: true, value: JSON.parse(await readBody(req)) }
  } catch {
    json(res, 400, { ok: false, error: { code: 'BadRequest', message: '请求体必须是 JSON' } })
    return { ok: false }
  }
}

function validationFailure(res, check) {
  return json(res, 400, {
    ok: false,
    saved: false,
    validation: { fields: check.fields },
    error: { code: 'InvalidCredentialFormat', message: '凭证格式不正确，请按表单提示修改 AccessKey ID / AccessKey Secret' },
  })
}

export function apply(ctx) {
  const state = { cache: null, cacheKey: null, cacheAt: 0, lastRefreshAt: 0, lastPayload: null, lastPayloadKey: null, inflight: null, credentialKey: null, generation: 0 }

  ctx.effect(() => {
    const disposers = []
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/overview`,
      handler: async (req, res) => {
        if (req.method !== 'GET') return json(res, 405, { ok: false, error: { code: 'MethodNotAllowed', message: '只支持 GET' } })
        if (!trustedRequest(req)) return json(res, 403, { ok: false, error: { code: 'NotTrusted', message: '只接受本机请求' } })
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        const force = url.searchParams.get('refresh') === '1'
        try {
          json(res, 200, await buildOverview(ctx, state, force))
        } catch (error) {
          let pair = null
          try { pair = await readCredentialPair(ctx) } catch { /* 读取失败时没有密钥可用于脱敏，按空密钥处理 */ }
          json(res, 500, { ok: false, error: internalError(error, pair?.accessKeyId || '', pair?.accessKeySecret || '') })
        }
      },
    }))

    // 保存前先「测试连接」：只发只读查询，不写任何状态。签名错误/Key 不存在直接拒绝保存，
    // 其余错误（权限、限流、网络等）允许保存，由页面给出对应的修复引导。
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/credentials/test`,
      handler: async (req, res) => {
        if (req.method !== 'POST') return json(res, 405, { ok: false, error: { code: 'MethodNotAllowed', message: '只支持 POST' } })
        if (!trustedRequest(req)) return json(res, 403, { ok: false, error: { code: 'NotTrusted', message: '只接受本机请求' } })
        const parsed = await readJsonBody(req, res)
        if (!parsed.ok) return
        const check = validateCredentials(parsed.value)
        if (!check.ok) return validationFailure(res, check)
        const { accessKeyId, accessKeySecret } = check.normalized
        try {
          const verify = await verifyCredentials(accessKeyId, accessKeySecret, callApi, { version: PLUGIN_VERSION })
          json(res, 200, { ...verify, testedAt: new Date().toISOString() })
        } catch (error) {
          json(res, 500, { ok: false, saved: false, error: internalError(error, accessKeyId, accessKeySecret) })
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/credentials`,
      handler: async (req, res) => {
        if (!trustedRequest(req)) return json(res, 403, { ok: false, error: { code: 'NotTrusted', message: '只接受本机请求' } })
        if (req.method === 'DELETE') {
          const oldId = await readStoredCredential(ctx, CREDENTIAL_ID)
          const oldSecret = await readStoredCredential(ctx, CREDENTIAL_SECRET)
          if (!oldId.ok || !oldSecret.ok) {
            const remaining = await readCredentialPair(ctx)
            return json(res, 500, {
              ok: false,
              configured: Boolean(remaining),
              credentialSource: remaining?.credentialSource || null,
              partial: false,
              rolledBack: false,
              error: credentialOperationError('CredentialDeleteFailed', '无法读取现有凭据，未执行删除', '', '', { accessKeyId: oldId.value, accessKeySecret: oldSecret.value }),
            })
          }
          const previous = { accessKeyId: oldId.value, accessKeySecret: oldSecret.value }
          let deleteError = null
          try {
            // 先删 Secret 再删 ID：即使中途失败，也不会留下「ID 已删、Secret 还在」的孤儿。
            await ctx.credentials.unset(CREDENTIAL_SECRET)
            await ctx.credentials.unset(CREDENTIAL_ID)
          } catch (error) {
            deleteError = error
          }
          invalidateOverviewState(state)
          if (deleteError) {
            const restoredSecret = await restoreCredential(ctx, CREDENTIAL_SECRET, oldSecret.value)
            const restoredId = await restoreCredential(ctx, CREDENTIAL_ID, oldId.value)
            const rolledBack = restoredSecret && restoredId
            const message = rolledBack
              ? `凭据删除失败，已恢复原有凭据：${deleteError?.message || deleteError}`
              : `凭据删除失败，且自动回滚未完成，凭据可能处于部分状态，请重试删除：${deleteError?.message || deleteError}`
            const remaining = await readCredentialPair(ctx)
            return json(res, 500, {
              ok: false,
              configured: Boolean(remaining),
              credentialSource: remaining?.credentialSource || null,
              partial: !rolledBack,
              rolledBack,
              error: credentialOperationError('CredentialDeleteFailed', message, '', '', previous),
            })
          }
          const remaining = await readCredentialPair(ctx)
          return json(res, 200, {
            ok: true,
            configured: Boolean(remaining),
            credentialSource: remaining?.credentialSource || null,
            maskedAccessKeyId: remaining ? maskAccessKeyId(remaining.accessKeyId) : null,
          })
        }
        if (req.method !== 'POST') return json(res, 405, { ok: false, error: { code: 'MethodNotAllowed', message: '只支持 POST / DELETE' } })
        const parsed = await readJsonBody(req, res)
        if (!parsed.ok) return
        const check = validateCredentials(parsed.value)
        if (!check.ok) return validationFailure(res, check)
        const { accessKeyId, accessKeySecret } = check.normalized

        let verify
        try {
          verify = await verifyCredentials(accessKeyId, accessKeySecret, callApi, { version: PLUGIN_VERSION })
        } catch (error) {
          return json(res, 500, { ok: false, saved: false, error: internalError(error, accessKeyId, accessKeySecret) })
        }
        const kind = verify.ok ? null : classifyApiError(verify.error)
        // 只有验证通过或「权限不足」这类说明 Key 本身有效的错误才落盘。
        // 网络/限流/上游 5xx/未知错误可能只是暂时故障，不能拿它们覆盖仍可能有效的旧凭据。
        const persistable = verify.ok || isPermissionKind(kind)
        if (!persistable) {
          const existing = await readCredentialPair(ctx)
          const retryable = kind === 'network' || kind === 'throttled' || kind === 'upstream' || kind === 'unknown'
          return json(res, 200, {
            ...verify,
            ok: false,
            saved: false,
            keptExisting: Boolean(existing),
            credentialSource: existing?.credentialSource || null,
            retryable,
            testedAt: new Date().toISOString(),
          })
        }
        const oldId = await readStoredCredential(ctx, CREDENTIAL_ID)
        const oldSecret = await readStoredCredential(ctx, CREDENTIAL_SECRET)
        if (!oldId.ok || !oldSecret.ok) {
          return json(res, 500, {
            ok: false,
            saved: false,
            partial: false,
            rolledBack: false,
            error: credentialOperationError('CredentialWriteFailed', '无法读取现有凭据，未保存新凭据', accessKeyId, accessKeySecret),
          })
        }
        const previous = { accessKeyId: oldId.value, accessKeySecret: oldSecret.value }
        let writeError = null
        try {
          await ctx.credentials.set(CREDENTIAL_ID, accessKeyId)
          await ctx.credentials.set(CREDENTIAL_SECRET, accessKeySecret)
        } catch (error) {
          writeError = error
        }
        invalidateOverviewState(state)
        if (writeError) {
          const restoredId = await restoreCredential(ctx, CREDENTIAL_ID, oldId.value)
          const restoredSecret = await restoreCredential(ctx, CREDENTIAL_SECRET, oldSecret.value)
          const rolledBack = restoredId && restoredSecret
          const message = rolledBack
            ? `凭据保存失败，已恢复原有凭据：${writeError?.message || writeError}`
            : `凭据保存失败，且自动回滚未完成，凭据可能处于部分写入状态，请重新保存或删除凭据：${writeError?.message || writeError}`
          return json(res, 500, {
            ok: false,
            saved: false,
            partial: !rolledBack,
            rolledBack,
            error: credentialOperationError('CredentialWriteFailed', message, accessKeyId, accessKeySecret, previous),
          })
        }
        const saved = { ...verify, ok: verify.ok, saved: true, configured: true, credentialSource: 'store', maskedAccessKeyId: maskAccessKeyId(accessKeyId), testedAt: new Date().toISOString() }
        json(res, 200, saved)
      },
    }))
    return () => { for (const dispose of disposers) dispose() }
  }, 'dsh-aliyun-coupon: routes')
}
