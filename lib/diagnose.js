/**
 * 错误分类、修复引导与诊断信息生成（纯函数，便于单测）。
 * 这里不发起网络请求，也不读取任何凭据存储。
 */

const LINKS = {
  ramUsers: { url: 'https://ram.console.aliyun.com/users', label: { zh: 'RAM 控制台 · 用户（创建/查看子用户）', en: 'RAM console · Users (create/view sub-users)' } },
  policyDoc: { url: 'https://www.alibabacloud.com/help/zh/ram/developer-reference/aliyunbssreadonlyaccess', label: { zh: 'AliyunBSSReadOnlyAccess 策略说明（官方文档）', en: 'AliyunBSSReadOnlyAccess policy reference (official docs)' } },
  coupons: { url: 'https://usercenter2.aliyun.com/coupons', label: { zh: '阿里云费用中心 · 卡券/优惠券', en: 'Aliyun Billing · Coupons' } },
  expense: { url: 'https://expense.console.aliyun.com/', label: { zh: '阿里云费用与成本控制台', en: 'Aliyun Billing & Cost Management console' } },
  akDoc: { url: 'https://help.aliyun.com/zh/ram/user-guide/create-an-accesskey-pair', label: { zh: '如何创建 AccessKey（官方文档）', en: 'Create an AccessKey (official docs)' } },
  workorder: { url: 'https://workorder.console.aliyun.com/', label: { zh: '阿里云工单', en: 'Aliyun support tickets' } },
  aliyunHome: { url: 'https://www.aliyun.com', label: { zh: '阿里云官网（测试网络）', en: 'Aliyun homepage (network check)' } },
}

/** 自定义策略：系统策略 AliyunBSSReadOnlyAccess 不含 bss:QueryPrice，需要单独补。 */
export const QUERY_PRICE_POLICY_NAME = 'dsh-aliyun-coupon-query-price'
export const QUERY_PRICE_POLICY_JSON = '{"Version":"1","Statement":[{"Effect":"Allow","Action":["bss:QueryPrice"],"Resource":"*"}]}'

function guide(title, what, steps, linkIds, extra = {}) {
  const zh = { title: title.zh, what: what.zh, steps: steps?.zh || [], links: linkIds }
  const en = { title: title.en, what: what.en, steps: steps?.en || [], links: linkIds }
  if (extra.copyPolicy) {
    zh.copyPolicy = extra.copyPolicy.zh
    en.copyPolicy = extra.copyPolicy.en
  }
  return { zh, en }
}

/**
 * 每种「kind」一页修复引导：发生了什么(what) / 去哪改怎么改(steps) / 直达链接(links)。
 * links 里是 LINKS 的 key，由 guideFor 解析成 {url,label}。
 */
const GUIDES = {
  invalid_key: guide(
    { zh: '阿里云找不到这个 AccessKey ID', en: 'Aliyun does not recognize this AccessKey ID' },
    { zh: '阿里云不认识你填的 AccessKey ID：可能复制错了、少了几位，或者这个 AccessKey 已经被删除。它和百炼的 sk- 开头的 API Key 不是一回事。', en: 'Aliyun does not recognize this AccessKey ID: it may be mistyped, truncated, or already deleted. It is not the same as a Bailian "sk-" API key.' },
    {
      zh: ['打开 RAM 控制台「用户」页，点开这个 AccessKey 所属的子用户 →「认证管理」，核对 AccessKey ID 是否一致。', '如果列表里找不到这个 ID，说明它已被删除：点「创建 AccessKey」生成一对新的（Secret 只显示一次），回到向导第 3 步重新粘贴。', '确认你填的是 RAM 子用户的 AccessKey，而不是百炼/DashScope 控制台里的 API Key。'],
      en: ['Open the RAM console Users page, open the sub-user that owns this AccessKey, then Authentication to verify the AccessKey ID.', 'If the ID is not listed it was deleted: click Create AccessKey (the Secret is shown only once) and paste the new pair in step 3.', 'Make sure this is a RAM sub-user AccessKey, not an API key from the Bailian/DashScope console.'],
    },
    ['ramUsers', 'akDoc'],
  ),
  bad_signature: guide(
    { zh: 'AccessKey Secret 不匹配', en: 'AccessKey Secret does not match' },
    { zh: 'AccessKey ID 查到了，但 Secret 校验没通过（SignatureDoesNotMatch）。通常是 Secret 复制不完整、混进了空格，或者和这个 ID 不是同一对。', en: 'The AccessKey ID exists but the secret verification failed (SignatureDoesNotMatch). The Secret is usually incomplete, has stray spaces, or belongs to a different AccessKey.' },
    {
      zh: ['回 RAM 控制台 → 该子用户 →「认证管理」，重新复制这个 AccessKey ID 对应的 Secret（不是 ID 本身）。', 'Secret 只在创建时完整显示一次；如果没保存，直接点「创建 AccessKey」新建一对，旧的可以停用或删除。', '用「粘贴」而不是手输，前后不要带空格；插件会自动去掉首尾空格。'],
      en: ['Go back to the RAM console → the sub-user → Authentication and copy the Secret that belongs to this AccessKey ID (not the ID itself).', 'The Secret is shown in full only once at creation; if lost, click Create AccessKey to get a new pair and disable/delete the old one.', 'Paste instead of typing, and avoid leading/trailing spaces; the plugin trims them.'],
    },
    ['ramUsers', 'akDoc'],
  ),
  clock_skew: guide(
    { zh: '本机时间与阿里云服务器偏差过大', en: 'Your computer clock is too far off from Aliyun' },
    { zh: '阿里云拒绝了这次请求，因为本机时间与服务器时间相差太大（InvalidTimeStamp.Expired / RequestTimeTooSkewed）。这通常不是 AccessKey 本身的问题，校准系统时间后重试即可。', en: 'Aliyun rejected the request because the local clock differs too much from server time (InvalidTimeStamp.Expired / RequestTimeTooSkewed). This is usually not a problem with the AccessKey itself; sync your system clock and retry.' },
    {
      zh: ['打开系统「日期和时间」设置，开启「自动设置时间」并立即同步。', '确认时区正确（例如中国标准时间 UTC+8），然后回插件点「重试」。', '如果仍然失败，检查是否手动改过时间，或虚拟机/容器暂停后是否发生了时钟漂移；必要时向管理员或阿里云工单求助。'],
      en: ['Open the system Date & Time settings, turn on automatic time setting, and sync now.', 'Make sure the time zone is correct (for example China Standard Time, UTC+8), then click Retry in the plugin.', 'If it still fails, check for a manually changed clock or drift after a VM/container was paused; ask your administrator or open an Aliyun support ticket if needed.'],
    },
    ['workorder'],
  ),
  permission: guide(
    { zh: '子用户还没有查询代金券的权限', en: 'The sub-user has no permission to query coupons' },
    { zh: '这对密钥本身没问题，但当前 RAM 子用户没被允许调用优惠券接口。新创建的子用户默认没有任何权限，需要手动授权。', en: 'The key pair is valid, but this RAM sub-user is not allowed to call the coupon API. A newly created sub-user has no permissions until you grant them.' },
    {
      zh: ['打开 RAM 控制台「用户」页，找到这个 AccessKey 所属的子用户，点右侧「新增授权」。', '权限范围选「账号级别」，在系统策略里搜索 AliyunBSSReadOnlyAccess，勾选并确定。', '等约 10 秒后点「重试」。如果还不行，确认你授权的是 AccessKey 对应的那个子用户。'],
      en: ['Open the RAM console Users page, find the sub-user that owns this AccessKey, and click Add Permissions.', 'Choose the account level scope, search for AliyunBSSReadOnlyAccess under system policies, select it and confirm.', 'Wait about 10 seconds and click Retry. If it still fails, make sure you granted the sub-user that owns this AccessKey.'],
    },
    ['ramUsers', 'policyDoc'],
  ),
  query_price: guide(
    { zh: '还缺一个折扣查询权限（bss:QueryPrice）', en: 'One more permission is missing: bss:QueryPrice' },
    { zh: '阿里云返回 SubAccountNoQueryPricePermission：子用户能调用接口，但没有「折扣/优惠券查询」权限。系统策略 AliyunBSSReadOnlyAccess 里不含 bss:QueryPrice，需要单独补一条自定义策略。在补好之前，插件会自动回退到旧版 QueryCashCoupons 接口；如果旧接口也取不到，就会停在这里。', en: 'Aliyun returned SubAccountNoQueryPricePermission: the sub-user can call the API but lacks the discount/price query permission. The managed policy AliyunBSSReadOnlyAccess does not include bss:QueryPrice, so add a small custom policy. Until then the plugin falls back to the legacy QueryCashCoupons API; if that also returns nothing you will see this page.' },
    {
      zh: ['打开 RAM 控制台「用户」页 → 该子用户 →「新增授权」→ 权限范围选「账号级别」。', '在授权页点「创建自定义策略」，把下面这段 JSON 粘进去（名称可以用 dsh-aliyun-coupon-query-price），确定后勾选它完成授权。', '等约 10 秒后点「重试」。'],
      en: ['Open the RAM console Users page → the sub-user → Add Permissions → account level scope.', 'On the authorization page click Create Custom Policy, paste the JSON below (name it dsh-aliyun-coupon-query-price), confirm and select it to finish granting.', 'Wait about 10 seconds and click Retry.'],
    },
    ['ramUsers', 'policyDoc'],
    { copyPolicy: { zh: QUERY_PRICE_POLICY_JSON, en: QUERY_PRICE_POLICY_JSON } },
  ),
  query_price_account: guide(
    { zh: '主账号还没开通「折扣查询」权限', en: 'The root account lacks the discount query permission' },
    { zh: '阿里云返回 AccountNoQueryPricePermission：不是这对 Key 填错，而是这个阿里云主账号本身没有查询优惠券折扣价格的权限（常见于未开通或被风控）。插件会自动回退到旧版 QueryCashCoupons；如果仍然取不到，就停在这里。', en: 'Aliyun returned AccountNoQueryPricePermission: the key pair is fine, but the Aliyun account itself may not query coupon discount prices (often not activated or restricted). The plugin falls back to the legacy QueryCashCoupons API; if that also yields nothing you land here.' },
    {
      zh: ['用主账号登录阿里云，打开费用与成本控制台 → 卡券页面，按页面提示开通或查看优惠权益。', '如果主账号也查不到：用主账号提交工单，说明「BSS OpenAPI DescribeCoupon 返回 AccountNoQueryPricePermission，如何开通 bss:QueryPrice」。', '也可以先点「重试」：旧接口取到数据时仍会正常显示。'],
      en: ['Sign in with the root account, open the Billing & Cost Management console → Coupons, and follow any activation prompt.', 'If the root account also cannot query: file a ticket stating "BSS OpenAPI DescribeCoupon returns AccountNoQueryPricePermission; how to enable bss:QueryPrice".', 'You can also click Retry first: data from the legacy API is still shown when available.'],
    },
    ['expense', 'coupons', 'workorder'],
  ),
  throttled: guide(
    { zh: '阿里云限流了，停一会儿再试', en: 'Aliyun is rate limiting, wait a moment' },
    { zh: '请求太频繁，阿里云暂时拒绝了这次查询。不是 Key 或权限的问题，等几十秒再试通常就好。', en: 'Too many requests; Aliyun temporarily rejected this query. This is neither a key nor a permission problem—waiting usually fixes it.' },
    {
      zh: ['等 30–60 秒，再点「重试」或「刷新」。', '不要连续快速点刷新：宿主有 60 秒缓存，连续点不会更快，反而更容易被限流。', '如果一直限流，过几分钟再试；也可以先去阿里云控制台「卡券」页查看。'],
      en: ['Wait 30–60 seconds, then click Retry or Refresh.', 'Do not click Refresh repeatedly: the host caches results for 60 seconds, so it will not be faster and may trigger more throttling.', 'If throttling persists, wait a few minutes or check the Aliyun console Coupons page in the meantime.'],
    },
    ['coupons'],
  ),
  not_activated: guide(
    { zh: '费用中心接口还没开通或不可用', en: 'The billing API is not activated or unavailable' },
    { zh: '阿里云提示这个账号可能还没开通费用中心（BSS OpenAPI），或该接口在当前账号/站点不可用。插件已经尝试了新旧两个接口，仍然没拿到数据。', en: 'Aliyun indicates this account may not have activated Billing (BSS OpenAPI), or the API is unavailable for this account/site. The plugin already tried both the new and legacy APIs.' },
    {
      zh: ['用主账号登录费用与成本控制台；如出现开通或初始化提示，按页面引导完成。', '确认控制台「卡券」页面能正常打开并看到代金券。', '完成后再回插件点「重试」；仍报错时复制诊断信息发给维护者。'],
      en: ['Sign in to the Billing & Cost Management console with the root account and follow any activation or setup prompt.', 'Check that the Coupons page opens normally and lists coupons.', 'Then click Retry in the plugin; if it still fails, copy the diagnostics and send them to the maintainer.'],
    },
    ['expense', 'coupons'],
  ),
  not_applicable: guide(
    { zh: '旧版接口不适用于这个账号', en: 'The legacy API does not apply to this account' },
    { zh: '阿里云返回 NotApplicable：旧版 QueryCashCoupons 接口不适用于当前账号类型。通常新版 DescribeCoupon 仍可用；如果两个接口都失败，需要联系维护者确认。', en: 'Aliyun returned NotApplicable: the legacy QueryCashCoupons API does not apply to this account type. Usually the newer DescribeCoupon still works; if both fail, contact the maintainer.' },
    {
      zh: ['点「重试」再查一次：账号状态变化或临时故障可能已经恢复。', '仍失败且你确信账号里有券：用主账号到阿里云控制台「卡券」页核对，并复制诊断信息发给维护者。'],
      en: ['Click Retry once: an account state change or transient failure may have cleared.', 'If it still fails and you know you have coupons: check the Aliyun console Coupons page with the root account, and send the diagnostics to the maintainer.'],
    },
    ['coupons'],
  ),
  network: guide(
    { zh: '连不上阿里云', en: 'Cannot reach Aliyun' },
    { zh: '插件没能连到 business.aliyuncs.com。本机网络、代理或防火墙可能拦住了这次请求。插件只会访问这个域名，不会发送到别处。', en: 'The plugin could not reach business.aliyuncs.com. Local network, a proxy or a firewall may be blocking the request. The plugin only talks to that host.' },
    {
      zh: ['确认这台电脑能正常上网，浏览器能打开阿里云官网。', '如果开了系统代理或 VPN，确认它允许访问 business.aliyuncs.com，或暂时关闭代理再试。', '点「重试」。'],
      en: ['Make sure this computer is online and can open the Aliyun homepage in a browser.', 'If a system proxy or VPN is on, allow business.aliyuncs.com or temporarily disable it and try again.', 'Click Retry.'],
    },
    ['aliyunHome'],
  ),
  upstream: guide(
    { zh: '阿里云服务暂时出错', en: 'Aliyun service returned an error' },
    { zh: '阿里云返回了服务端错误。通常和你填的 Key、权限无关，是对方服务临时不稳定，或返回了看不懂的响应。', en: 'Aliyun returned a server-side error. It is usually unrelated to your key or permissions: the service is temporarily unstable or returned an unexpected response.' },
    {
      zh: ['等 30 秒点「重试」。', '如果一直这样，先去阿里云控制台「卡券」页看能否正常打开。', '点「复制诊断信息」发给维护者，里面有请求 ID 可帮阿里云定位。'],
      en: ['Wait 30 seconds and click Retry.', 'If it persists, check whether the Aliyun console Coupons page opens.', 'Click Copy diagnostics and send it to the maintainer; it contains request IDs for Aliyun.'],
    },
    ['coupons'],
  ),
  unknown: guide(
    { zh: '查询没成功，需要再确认一下', en: 'The query failed and needs a closer look' },
    { zh: '阿里云返回了插件还没见过的错误。可能是接口调整，也可能和当前账号状态有关。', en: 'Aliyun returned an error the plugin has not seen before. The API may have changed or the account may be in a special state.' },
    {
      zh: ['先点「重试」；仍然失败就复制诊断信息。', '期间可以直接到阿里云控制台「卡券」页核对余额。', '把复制的诊断信息发给维护者（里面不含 Secret）。'],
      en: ['Click Retry first; if it still fails, copy the diagnostics.', 'In the meantime you can check the balance on the Aliyun console Coupons page.', 'Send the diagnostics to the maintainer (they contain no Secret).'],
    },
    ['coupons'],
  ),
}

/** 所有可能的错误类别（供测试与前端参考）。 */
export const ERROR_KINDS = Object.keys(GUIDES)

const PERMISSION_KINDS = new Set(['permission', 'query_price', 'query_price_account'])
const PERMISSION_PROBE_KINDS = new Set(['permission', 'query_price', 'query_price_account', 'not_activated', 'not_applicable'])

/** 某个错误是否属于「权限类」（用于判断空列表是否可能由权限不足造成）。 */
export function isPermissionKind(kind) {
  return PERMISSION_KINDS.has(kind)
}

/** 空列表校验探针被拒时，哪些错误算「权限不足查不到」。 */
export function isPermissionProbeKind(kind) {
  return PERMISSION_PROBE_KINDS.has(kind)
}

export function errorCode(error) {
  return typeof error?.code === 'string' && error.code ? error.code : 'UnknownError'
}

/**
 * 把阿里云的错误（或插件本地错误）归到固定的几类。
 * @param {{ code?: string, message?: string, httpStatus?: number }} error
 * @returns {string} ERROR_KINDS 之一
 */
export function classifyApiError(error) {
  const code = errorCode(error)
  const lower = code.toLowerCase()
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : ''

  if (lower.startsWith('invalidaccesskeyid') || lower.includes('accesskeydisabled') || lower.includes('accesskeyinactive')) return 'invalid_key'
  if (lower === 'signaturedoesnotmatch' || lower === 'incompletesignature' || lower === 'signaturenotmatch') return 'bad_signature'
  if (lower === 'accountnoquerypricepermission') return 'query_price_account'
  if (lower.includes('noquerypricepermission')) return 'query_price'
  if (lower === 'invalidtimestamp.expired' || lower === 'requesttimetooskewed') return 'clock_skew'
  if (lower.startsWith('forbidden') || lower.startsWith('nopermission') || lower.startsWith('notauthorized') || lower.startsWith('accessdenied') || lower.startsWith('unauthorized')) return 'permission'
  if (lower.startsWith('throttling') || lower.includes('flowcontrol') || lower.includes('ratelimit')) return 'throttled'
  if (lower === 'notapplicable') return 'not_applicable'
  if (lower.startsWith('invalidapi') || lower.includes('notactivated') || lower.includes('notopen') || lower.includes('servicenot') || lower.includes('accountnotopen')) return 'not_activated'
  if (lower === 'networkerror' || lower === 'timeouterror' || lower === 'requesttimeout' || lower === 'econnrefused' || lower === 'enotfound') return 'network'
  if (lower.startsWith('internal') || lower === 'serviceunavailable' || lower === 'undefinederror' || lower === 'badresponse' || lower === 'responsetoolarge') return 'upstream'

  if (/未开通|未启用|尚未开通|not\s*(been\s*)?(activated|opened|open)\b|have not activated|has not activated|haven't activated|service is not open/.test(message)) return 'not_activated'
  const status = Number(error?.httpStatus)
  // 有些网关/代理错误不返回阿里云 Code（只有 HTTP 状态），或只有插件合成的 HttpError。
  // 401/403 按权限不足处理，5xx 按上游故障处理，不再落到含糊的 unknown。
  if (status === 401 || status === 403) return 'permission'
  if (status >= 500) return 'upstream'
  if (lower === 'httperror') return 'upstream'
  return 'unknown'
}

/**
 * 生成某类错误的引导对象（已把 links 解析成 {url,label:{zh,en}}）。
 * @param {string} kind
 */
export function guideFor(kind) {
  const source = GUIDES[kind] || GUIDES.unknown
  const resolve = (entry) => {
    const links = (entry.links || []).map((id) => LINKS[id]).filter(Boolean)
    const out = { title: entry.title, what: entry.what, steps: entry.steps, links }
    if (entry.copyPolicy) out.copyPolicy = entry.copyPolicy
    return out
  }
  return { kind: GUIDES[kind] ? kind : 'unknown', zh: resolve(source.zh), en: resolve(source.en) }
}

/** @param {{ code?: string, message?: string, httpStatus?: number }} error */
export function buildGuide(error) {
  return guideFor(classifyApiError(error))
}

/** 掩码后的 AccessKey ID（可公开展示 / 放进诊断信息）：前 6 位 + … + 后 4 位。 */
export function maskAccessKeyId(accessKeyId) {
  const value = typeof accessKeyId === 'string' ? accessKeyId.trim() : ''
  if (!value) return null
  if (value.length <= 10) return `${value.slice(0, 2)}…`
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

/**
 * 把文本里任何可能泄露的密钥替换掉。Secret 一律替换；AccessKey ID 若给出则替换为掩码形式。
 * 空字符串 / 太短的值不参与替换（避免误伤正常文字）。
 */
export function redactSensitive(text, secrets = {}) {
  let out = String(text ?? '')
  const secret = typeof secrets.accessKeySecret === 'string' ? secrets.accessKeySecret : ''
  if (secret.length >= 8) out = out.split(secret).join('[redacted]')
  const id = typeof secrets.accessKeyId === 'string' ? secrets.accessKeyId : ''
  if (id.length >= 8) {
    const masked = maskAccessKeyId(id)
    out = out.split(id).join(`${masked}(已脱敏)`)
  }
  return out
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 生成「复制诊断信息」的纯文本。调用方传入并存下的 Secret 会被强制脱敏，
 * 因此即使上游错误消息里意外回显了密钥，也不会出现在剪贴板里。
 *
 * @param {{
 *   version?: string,
 *   generatedAt?: string,
 *   accessKeyId?: string,
 *   secrets?: { accessKeyId?: string, accessKeySecret?: string },
 *   attempts?: Array<{ action: string, version?: string, ok: boolean, count?: number, error?: { code?: string, message?: string, httpStatus?: number, requestId?: string } }>,
 *   error?: { code?: string, message?: string, httpStatus?: number, requestId?: string } | null,
 *   source?: string | null,
 *   emptyCheck?: { probe?: string, verified?: boolean | null, code?: string, failedApi?: string, probeVerified?: boolean, probeCode?: string, guide?: { kind?: string } } | null,
 * }} input
 * @returns {string}
 */
export function buildDiagnostics(input = {}) {
  const {
    version = '0.0.0',
    generatedAt = new Date().toISOString(),
    accessKeyId = '',
    secrets = {},
    attempts = [],
    error = null,
    source = null,
    emptyCheck = null,
  } = input

  const lines = []
  lines.push('dsh-aliyun-coupon 诊断信息')
  lines.push(`插件版本: ${version}`)
  lines.push(`生成时间: ${generatedAt}`)
  lines.push(`AccessKey ID 前缀: ${maskAccessKeyId(accessKeyId) || '（未配置）'}（已脱敏，不含 Secret）`)
  if (source) lines.push(`数据来源: ${source}`)
  lines.push('')
  lines.push('接口尝试:')
  if (!attempts.length) lines.push('- （无）')
  for (const attempt of attempts) {
    const api = `${attempt.action}${attempt.version ? `(${attempt.version})` : ''}`
    if (attempt.ok) {
      lines.push(`- ${api}: 成功${typeof attempt.count === 'number' ? `（返回 ${attempt.count} 条）` : ''}`)
    } else {
      const err = attempt.error || {}
      const status = err.httpStatus != null ? `（HTTP ${err.httpStatus}）` : ''
      const requestId = err.requestId ? ` RequestId=${err.requestId}` : ''
      lines.push(`- ${api}: 失败 ${err.code || 'UnknownError'}${status}${requestId}`)
    }
  }
  if (emptyCheck) {
    lines.push('')
    if (emptyCheck.verified === true) {
      lines.push('空列表校验: QueryAccountBalance 探针调用成功，凭证与只读权限正常。')
    } else if (emptyCheck.verified === false) {
      if (emptyCheck.failedApi && emptyCheck.failedApi !== 'QueryAccountBalance') {
        const probeNote = emptyCheck.probeVerified ? '；QueryAccountBalance 探针调用成功' : ''
        lines.push(`空列表校验: 券接口 ${emptyCheck.failedApi} 被拒绝（${emptyCheck.code || 'UnknownError'}），可能是权限不足导致返回空列表${probeNote}。`)
      } else {
        lines.push(`空列表校验: 账号资产查询探针被拒绝（${emptyCheck.code || 'UnknownError'}），可能是权限不足导致查不到数据。`)
      }
    } else if (emptyCheck.probe) {
      if (emptyCheck.failedApi && emptyCheck.failedApi !== 'QueryAccountBalance') {
        const probeNote = emptyCheck.probeVerified
          ? 'QueryAccountBalance 探针调用成功'
          : `探针 ${emptyCheck.probe}${emptyCheck.probeCode ? ` 失败（${emptyCheck.probeCode}）` : ' 未通过'}`
        lines.push(`空列表校验: 券接口 ${emptyCheck.failedApi} 失败（${emptyCheck.code || 'UnknownError'}），${probeNote}，无法确认是否真的没有券。`)
      } else {
        lines.push(`空列表校验: 探针 ${emptyCheck.probe}${emptyCheck.code ? ` 失败（${emptyCheck.code}）` : ' 未通过'}，结果无法确定。`)
      }
    }
  }
  lines.push('')
  if (error) {
    const status = error.httpStatus != null ? `（HTTP ${error.httpStatus}）` : ''
    lines.push(`最终错误: ${error.code || 'UnknownError'}${status}`)
    if (error.requestId) lines.push(`RequestId: ${error.requestId}`)
    if (error.message) lines.push(`上游消息: ${oneLine(error.message)}`)
  } else {
    lines.push('最终错误: 无')
  }
  lines.push('')
  lines.push('说明: 本信息不含 AccessKey Secret，AccessKey ID 仅保留脱敏前缀，可放心粘贴给维护者。')

  return redactSensitive(lines.join('\n'), { accessKeyId, accessKeySecret: secrets?.accessKeySecret })
}
