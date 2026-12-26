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
const SEVERITY = ['invalid_key', 'bad_signature', 'clock_skew', 'query_price_account', 'query_price', 'not_activated', 'not_applicable', 'permission', 'throttled', 'network', 'upstream', 'unknown']

function severityOf(info) {
  const index = SEVERITY.indexOf(classifyApiError(info))
  return index === -1 ? SEVERITY.length : index
}

/**
 * 统一错误结构。传了 secrets 时先完整脱敏、再截断：如果先截断，跨越 300 字符边界的
 * Secret/AccessKey ID 会只剩前缀，之后再按完整密钥匹配就脱不掉了。
 */
export function toErrorInfo(error, action, secrets = null) {
  const code = errorCode(error)
  let message = String(error?.message ?? error ?? '')
  if (secrets) message = redactSensitive(message, secrets)
  const info = { code, message: message.slice(0, 300) }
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
  // 阿里云部分券状态叫 Unused / NotUsed：必须先判「未使用」，否则会被 used 子串误判成已用完。
  const compact = text.replace(/[\s_-]+/g, '')
  if (compact.includes('unused') || compact.includes('notused')) return 'available'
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
    const info = toErrorInfo(error, spec.action, { accessKeyId, accessKeySecret })
    attempts.push({ action: spec.action, version: spec.version, ok: false, error: info })
    return { ok: false, error: info }
  }
}

const DESCRIBE_SPEC = { action: 'DescribeCoupon', version: API_VERSIONS.describe, params: { CurrentPage: 1, PageSize: 50 }, count: body => (Array.isArray(body?.Data) ? body.Data.length : 0) }
const CASH_SPEC = { action: 'QueryCashCoupons', version: API_VERSIONS.cash, params: {}, count: body => (Array.isArray(body?.Data?.CashCoupon) ? body.Data.CashCoupon.length : 0) }
const BALANCE_SPEC = { action: 'QueryAccountBalance', version: API_VERSIONS.balance, params: {} }
const DESCRIBE_PAGE_SIZE = 50
/** 安全上限：100 页 × 50 张 = 5000 张；超过时明确标记数据不完整，而不是假装汇总完整。 */
const MAX_DESCRIBE_PAGES = 100

/**
 * 按 TotalCount 翻页取全 DescribeCoupon。
 * - 后续页失败时保留已取到的数据，但 complete=false 并带上失败信息；
 * - 达到安全上限，或阿里云声称还有更多但返回空页/短页时，也标记 complete=false；
 * - TotalCount 缺失时退化为「不足一页即结束」。
 */
async function fetchDescribeCoupons(accessKeyId, accessKeySecret, callApi, attempts, options = {}) {
  const pageSize = options.pageSize || DESCRIBE_PAGE_SIZE
  const maxPages = options.maxPages || MAX_DESCRIBE_PAGES
  const raw = []
  let page = 1
  let totalCount = null
  let pagesFetched = 0
  let failure = null
  let truncated = false

  while (page <= maxPages) {
    const result = await attempt(attempts, {
      action: 'DescribeCoupon',
      version: API_VERSIONS.describe,
      params: { CurrentPage: page, PageSize: pageSize },
      count: body => (Array.isArray(body?.Data) ? body.Data.length : 0),
    }, accessKeyId, accessKeySecret, callApi)
    if (!result.ok) {
      failure = result.error
      break
    }
    pagesFetched = page
    const body = result.body || {}
    const data = Array.isArray(body.Data) ? body.Data : []
    raw.push(...data)
    const reportedTotal = Number(body.TotalCount)
    if (Number.isFinite(reportedTotal) && reportedTotal >= 0) totalCount = reportedTotal

    if (data.length === 0) {
      if (totalCount !== null && raw.length < totalCount) truncated = true
      break
    }
    if (totalCount !== null) {
      if (raw.length >= totalCount) break
      if (data.length < pageSize) {
        // 总数说还有，但这一页没满：无法确认取全，宁可标记不完整也不谎报完整。
        truncated = true
        break
      }
    } else if (data.length < pageSize) {
      break
    }
    if (page === maxPages) {
      truncated = true
      break
    }
    page += 1
  }

  return {
    raw,
    totalCount,
    pagesFetched,
    failure,
    truncated,
    complete: !failure && !truncated,
  }
}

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
 * @param {{ pageSize?: number, maxPages?: number }} [options] 测试连接可只取第一页第一条
 */
export async function queryCoupons(accessKeyId, accessKeySecret, callApi, options = {}) {
  const attempts = []
  const pageSize = Number.isInteger(options.pageSize) && options.pageSize > 0 ? options.pageSize : DESCRIBE_PAGE_SIZE
  const maxPages = Number.isInteger(options.maxPages) && options.maxPages > 0 ? options.maxPages : MAX_DESCRIBE_PAGES

  const described = await fetchDescribeCoupons(accessKeyId, accessKeySecret, callApi, attempts, { pageSize, maxPages })
  const primaryCoupons = described.raw.map(fromDescribeCoupon)
  if (primaryCoupons.length > 0) {
    return {
      status: 'ok',
      source: 'DescribeCoupon',
      coupons: primaryCoupons,
      attempts,
      pagination: {
        pageSize,
        pagesFetched: described.pagesFetched,
        loadedCount: primaryCoupons.length,
        totalCount: described.totalCount,
        complete: described.complete,
        truncated: described.truncated,
        error: described.failure,
      },
    }
  }

  const secondary = await attempt(attempts, CASH_SPEC, accessKeyId, accessKeySecret, callApi)
  const cashCoupons = secondary.ok ? (Array.isArray(secondary.body?.Data?.CashCoupon) ? secondary.body.Data.CashCoupon : []).map(fromCashCoupon) : []
  if (cashCoupons.length > 0) return { status: 'ok', source: 'QueryCashCoupons', coupons: cashCoupons, attempts }

  const succeeded = attempts.filter(item => item.ok)
  const failures = attempts.filter(item => !item.ok)

  if (succeeded.length === 0 && failures.length > 0) {
    const chosen = pickPrimaryError(attempts)
    if (isPermissionKind(classifyApiError(chosen.error))) {
      return { status: 'no_permission', error: chosen.error, attempts }
    }
    return { status: 'error', error: chosen.error, attempts }
  }

  // 至少一个券接口成功且为空：先按 empty 三态处理，失败的券接口信息保留在 attempts/诊断里。
  // 用只读的账号余额查询做探针：探针成功且两个券接口都成功空，才说明「真的没券」；
  // 任一券接口权限被拒 → 很可能空列表是权限不足；其它失败 → 无法确认。
  const source = succeeded.some(item => item.action === 'DescribeCoupon') ? 'DescribeCoupon' : 'QueryCashCoupons'
  const chosenFailure = failures.length > 0 ? pickPrimaryError(failures) : null
  const permissionFailure = chosenFailure && isPermissionKind(classifyApiError(chosenFailure.error)) ? chosenFailure : null
  const probe = await attempt(attempts, BALANCE_SPEC, accessKeyId, accessKeySecret, callApi)
  const emptyCheck = { probe: 'QueryAccountBalance', verified: null, probeVerified: probe.ok }
  if (!probe.ok) emptyCheck.probeCode = probe.error.code

  if (permissionFailure) {
    emptyCheck.verified = false
    emptyCheck.code = permissionFailure.error.code
    emptyCheck.failedApi = permissionFailure.action
    emptyCheck.guide = buildGuide(permissionFailure.error)
  } else if (probe.ok) {
    if (chosenFailure) {
      emptyCheck.code = chosenFailure.error.code
      emptyCheck.failedApi = chosenFailure.action
    } else {
      emptyCheck.verified = true
    }
  } else if (isPermissionProbeKind(classifyApiError(probe.error))) {
    emptyCheck.verified = false
    emptyCheck.code = probe.error.code
    emptyCheck.failedApi = 'QueryAccountBalance'
    emptyCheck.guide = buildGuide(probe.error)
  } else if (chosenFailure) {
    emptyCheck.code = chosenFailure.error.code
    emptyCheck.failedApi = chosenFailure.action
  } else {
    emptyCheck.code = probe.error.code
    emptyCheck.failedApi = 'QueryAccountBalance'
  }
  return { status: 'empty', source, coupons: [], attempts, emptyCheck }
}

function finishVerify(ok, fields, attempts, ctx, extra = {}) {
  const base = { ok, attempts }
  if (!ok) base.error = fields.error
  else Object.assign(base, fields)
  base.diagnostics = buildDiagnostics({
    version: ctx.version,
    accessKeyId: ctx.accessKeyId,
    secrets: { accessKeyId: ctx.accessKeyId, accessKeySecret: ctx.accessKeySecret },
    attempts,
    error: ok ? null : fields.error,
    source: ok ? fields.source : null,
    emptyCheck: extra.emptyCheck || null,
  })
  if (!ok) base.guide = buildGuide(fields.error)
  return base
}

/**
 * 「测试连接」：不保存任何东西，只验证这对 Key 能不能查代金券。
 * DescribeCoupon 失败会自动再试 QueryCashCoupons（两个都是只读 GET）。
 * @returns {Promise<{ ok: boolean, source?: string, fallback?: boolean, error?: object, guide?: object, attempts: Array, diagnostics: string }>}
 */
export async function verifyCredentials(accessKeyId, accessKeySecret, callApi, options = {}) {
  const ctx = { version: options.version || '0.0.0', accessKeyId, accessKeySecret }
  // 与 overview 走同一套判定：只取第一页第一条，不保存任何东西。
  const result = await queryCoupons(accessKeyId, accessKeySecret, callApi, { pageSize: 1, maxPages: 1 })
  if (result.status === 'ok' || result.status === 'empty') {
    const fields = {
      status: result.status,
      outcome: result.status,
      source: result.source,
      fallback: result.source !== 'DescribeCoupon',
    }
    if (result.status === 'empty') {
      fields.emptyCheck = result.emptyCheck
      if (result.emptyCheck && result.emptyCheck.guide) fields.guide = result.emptyCheck.guide
    }
    return finishVerify(true, fields, result.attempts, ctx, { emptyCheck: result.status === 'empty' ? result.emptyCheck : null })
  }
  return finishVerify(false, { status: result.status, outcome: result.status, error: result.error }, result.attempts, ctx)
}

export { maskAccessKeyId }
