/**
 * 查询与「测试连接」的编排逻辑：不关心 HTTP、签名和存储，只通过注入的 callApi 调阿里云。
 * 抽出来是为了能用 mock 覆盖「空列表 vs 无权限」「回退」「错误取舍」等分支，而不打真实接口。
 */
import { buildDiagnostics, buildGuide, classifyApiError, errorCode, maskAccessKeyId, redactSensitive } from './diagnose.js'
import { isPermissionKind, isPermissionProbeKind } from './diagnose.js'

export const API_VERSIONS = {
  describe: '2023-09-30',
  cash: '2017-12-14',
  balance: '2017-12-14',
}

/** 发生多次失败时，哪类错误更能说明根因（越靠前越优先展示）。 */
const SEVERITY = ['invalid_key', 'bad_signature', 'query_price_account', 'query_price', 'not_activated', 'not_applicable', 'permission', 'throttled', 'network', 'upstream', 'unknown']

function severityOf(info) {
  const index = SEVERITY.indexOf(classifyApiError(info))
  return index === -1 ? SEVERITY.length : index
}

export function toErrorInfo(error, action) {
  const code = errorCode(error)
  const info = { code, message: String(error?.message ?? error ?? '').slice(0, 300) }
  if (Number.isInteger(error?.httpStatus)) info.httpStatus = error.httpStatus
  if (error?.requestId) info.requestId = String(error.requestId)
  if (action) info.api = action
  return info
}

function sortBySeverity(failures) {
  return failures.slice().sort((a, b) => severityOf(a.error) - severityOf(b.error))
}

export function pickPrimaryError(attempts) {
  const failures = attempts.filter(attempt => !attempt.ok)
  if (!failures.length) return null
  return sortBySeverity(failures)[0]
}

/** 与旧版一致的字段归一化；coupon 的 no 已脱敏。 */
export function toNumber(value) {
  const number = Number.parseFloat(String(value ?? '').replace(/,/g, ''))
  return Number.isFinite(number) ? number : 0
}

export function normalizeStatus(raw) {
  const text = String(raw ?? '').toLowerCase()
  if (text.includes('avail')) return 'available'
  if (text.includes('expire')) return 'expired'
  if (text.includes('used') || text.includes('cancel') || text.includes('deduct')) return 'used'
  return 'other'
}

export function maskCouponNo(raw) {
  const text = String(raw ?? '')
  if (text.length <= 6) return text
  return `${text.slice(0, 4)}****${text.slice(-4)}`
}

export function fromDescribeCoupon(item = {}) {
  return {
    no: maskCouponNo(item.CouponNo),
    type: item.CouponTypeName || item.CouponType || '代金券',
    amount: toNumber(item.Amount),
    remaining: toNumber(item.RemainAmount),
    status: normalizeStatus(item.Status),
    start: item.StartTime || null,
    end: item.EndTime || null,
    currency: item.Currency || 'CNY',
    scope: Array.isArray(item.ItemNames) && item.ItemNames.length ? item.ItemNames.join('、') : '',
    note: item.Remark || '',
    limit: item.MoneyLimit || '',
  }
}

export function fromCashCoupon(item = {}) {
  return {
    no: maskCouponNo(item.CashCouponNo),
    type: '代金券',
    amount: toNumber(item.NominalValue),
    remaining: toNumber(item.Balance),
    status: normalizeStatus(item.Status),
    start: item.EffectiveTime || null,
    end: item.ExpiryTime || null,
    currency: 'CNY',
    scope: [item.ApplicableProducts, item.ApplicableScenarios].filter(Boolean).join(' · '),
    note: item.Description || '',
    limit: '',
  }
}

export function summarize(coupons) {
  const available = coupons.filter(coupon => coupon.status === 'available')
  const remaining = available.reduce((sum, coupon) => sum + coupon.remaining, 0)
  const faceValue = available.reduce((sum, coupon) => sum + coupon.amount, 0)
  const expiring = available
    .filter(coupon => coupon.end)
    .map(coupon => ({ coupon, time: Date.parse(coupon.end) }))
    .filter(entry => Number.isFinite(entry.time))
    .sort((a, b) => a.time - b.time)[0]
  return {
    remaining: Number(remaining.toFixed(2)),
    faceValue: Number(faceValue.toFixed(2)),
    used: Number(Math.max(faceValue - remaining, 0).toFixed(2)),
    availableCount: available.length,
    totalCount: coupons.length,
    currency: coupons.find(coupon => coupon.currency)?.currency || 'CNY',
    nextExpiry: expiring ? { at: expiring.coupon.end, no: expiring.coupon.no } : null,
  }
}

/** 单次接口调用；成功返回返回条数，失败把结构化的错误记到 attempts。 */
async function attempt(attempts, spec, accessKeyId, accessKeySecret, callApi) {
  try {
    const body = await callApi(spec.action, spec.version, spec.params || {}, accessKeyId, accessKeySecret)
    const count = spec.count ? spec.count(body) : undefined
    attempts.push({ action: spec.action, version: spec.version, ok: true, count })
    return { ok: true, body }
  } catch (error) {
    const info = toErrorInfo(error, spec.action)
    info.message = redactSensitive(info.message, { accessKeyId, accessKeySecret })
    attempts.push({ action: spec.action, version: spec.version, ok: false, error: info })
    return { ok: false, error: info }
  }
}

const DESCRIBE_SPEC = { action: 'DescribeCoupon', version: API_VERSIONS.describe, params: { CurrentPage: 1, PageSize: 50 }, count: body => (Array.isArray(body?.Data) ? body.Data.length : 0) }
const CASH_SPEC = { action: 'QueryCashCoupons', version: API_VERSIONS.cash, params: {}, count: body => (Array.isArray(body?.Data?.CashCoupon) ? body.Data.CashCoupon.length : 0) }
const BALANCE_SPEC = { action: 'QueryAccountBalance', version: API_VERSIONS.balance, params: {} }

/**
 * 查询代金券。
 *
 * - DescribeCoupon 有数据 → 直接返回；
 * - 为空或被拒 → 回退 QueryCashCoupons，有数据则返回；
 * - 两个都失败 → 若有权限类错误归为 no_permission（错误取最严重的一条）；
 * - 至少一个成功但两边都为空 → empty，并调用 QueryAccountBalance 探针判断「真的没券」还是「权限不足查不到」。
 *
 * @param {string} accessKeyId
 * @param {string} accessKeySecret
 * @param {(action: string, version: string, params: object, accessKeyId: string, accessKeySecret: string) => Promise<any>} callApi
 */
export async function queryCoupons(accessKeyId, accessKeySecret, callApi) {
  const attempts = []

  const primary = await attempt(attempts, DESCRIBE_SPEC, accessKeyId, accessKeySecret, callApi)
  const primaryCoupons = primary.ok ? (Array.isArray(primary.body?.Data) ? primary.body.Data : []).map(fromDescribeCoupon) : []
  if (primaryCoupons.length > 0) return { status: 'ok', source: 'DescribeCoupon', coupons: primaryCoupons, attempts }

  const secondary = await attempt(attempts, CASH_SPEC, accessKeyId, accessKeySecret, callApi)
  const cashCoupons = secondary.ok ? (Array.isArray(secondary.body?.Data?.CashCoupon) ? secondary.body.Data.CashCoupon : []).map(fromCashCoupon) : []
  if (cashCoupons.length > 0) return { status: 'ok', source: 'QueryCashCoupons', coupons: cashCoupons, attempts }

  const succeeded = attempts.filter(item => item.ok)
  const failures = attempts.filter(item => !item.ok)

  if (failures.length > 0) {
    const chosen = pickPrimaryError(attempts)
    if (isPermissionKind(classifyApiError(chosen.error))) {
      return { status: 'no_permission', error: chosen.error, attempts }
    }
    return { status: 'error', error: chosen.error, attempts }
  }

  // 两个接口都成功但都为空：再用只读的账号余额查询做一次探针。
  // 探针成功说明凭证与只读权限正常；探针被拒则很可能空列表是权限不足造成的。
  const source = succeeded.some(item => item.action === 'DescribeCoupon') ? 'DescribeCoupon' : 'QueryCashCoupons'
  const probe = await attempt(attempts, BALANCE_SPEC, accessKeyId, accessKeySecret, callApi)
  const emptyCheck = { probe: 'QueryAccountBalance', verified: null }
  if (probe.ok) {
    emptyCheck.verified = true
  } else {
    const kind = classifyApiError(probe.error)
    emptyCheck.code = probe.error.code
    if (isPermissionProbeKind(kind)) {
      emptyCheck.verified = false
      emptyCheck.guide = buildGuide(probe.error)
    }
  }
  return { status: 'empty', source, coupons: [], attempts, emptyCheck }
}

function finishVerify(ok, fields, attempts, extra, ctx) {
  const base = { ok, attempts }
  if (!ok) base.error = fields.error
  else Object.assign(base, fields)
  base.diagnostics = buildDiagnostics({ version: ctx.version, accessKeyId: ctx.accessKeyId, secrets: { accessKeyId: ctx.accessKeyId, accessKeySecret: ctx.accessKeySecret }, attempts, error: ok ? null : fields.error, source: ok ? fields.source : null })
  if (!ok) base.guide = buildGuide(fields.error)
  return base
}

/**
 * 「测试连接」：不保存任何东西，只验证这对 Key 能不能查代金券。
 * DescribeCoupon 失败会自动再试 QueryCashCoupons（两个都是只读 GET）。
 * @returns {Promise<{ ok: boolean, source?: string, fallback?: boolean, error?: object, guide?: object, attempts: Array, diagnostics: string }>}
 */
export async function verifyCredentials(accessKeyId, accessKeySecret, callApi, options = {}) {
  const attempts = []
  const ctx = { version: options.version || '0.0.0', accessKeyId, accessKeySecret }
  const primary = await attempt(attempts, { ...DESCRIBE_SPEC, params: { CurrentPage: 1, PageSize: 1 } }, accessKeyId, accessKeySecret, callApi)
  if (primary.ok) return finishVerify(true, { source: 'DescribeCoupon', fallback: false }, attempts, null, ctx)

  const secondary = await attempt(attempts, CASH_SPEC, accessKeyId, accessKeySecret, callApi)
  if (secondary.ok) return finishVerify(true, { source: 'QueryCashCoupons', fallback: true }, attempts, null, ctx)

  const chosen = pickPrimaryError(attempts) || { error: toErrorInfo(new Error('UnknownError'), undefined) }
  return finishVerify(false, { error: chosen.error }, attempts, null, ctx)
}

export { maskAccessKeyId }
