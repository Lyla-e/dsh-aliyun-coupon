/**
 * AccessKey 输入校验（浏览器与宿主端共用同一份规则，错误以 code 表示）。
 * 只做格式检查，不判断这对密钥是否真的有效——那要靠调用阿里云接口。
 */

/** RAM AccessKey ID：LTAI 开头，后接 12~30 位字母数字（阿里云当前为 20 位左右）。 */
export const AK_ID_PATTERN = /^LTAI[0-9A-Za-z]{12,30}$/

/** AccessKey Secret：字母数字，当前为 30 位；放宽到 16~64 位以兼容轮换后的长度。 */
export const AK_SECRET_PATTERN = /^[0-9A-Za-z]{16,64}$/

/**
 * 检查用户粘贴的 AccessKey 是否像一对「RAM 用户的 AccessKey」。
 *
 * @param {{ accessKeyId?: unknown, accessKeySecret?: unknown }} input
 * @returns {{ ok: boolean, fields: Array<{ field: 'accessKeyId' | 'accessKeySecret', code: string }>, normalized: { accessKeyId: string, accessKeySecret: string } }}
 */
export function validateCredentials(input) {
  const rawId = typeof input?.accessKeyId === 'string' ? input.accessKeyId : ''
  const rawSecret = typeof input?.accessKeySecret === 'string' ? input.accessKeySecret : ''
  const accessKeyId = rawId.trim()
  const accessKeySecret = rawSecret.trim()
  const fields = []

  if (!accessKeyId) {
    fields.push({ field: 'accessKeyId', code: 'missingId' })
  } else if (/^sk-/i.test(accessKeyId)) {
    // 百炼 / DashScope 的 API Key，不是 RAM AccessKey。
    fields.push({ field: 'accessKeyId', code: 'looksLikeBailianKey' })
  } else if (/^STS\./i.test(accessKeyId)) {
    fields.push({ field: 'accessKeyId', code: 'stsKey' })
  } else if (!accessKeyId.startsWith('LTAI')) {
    fields.push({ field: 'accessKeyId', code: 'badIdPrefix' })
  } else if (!AK_ID_PATTERN.test(accessKeyId)) {
    fields.push({ field: 'accessKeyId', code: 'badIdFormat' })
  }

  if (!accessKeySecret) {
    fields.push({ field: 'accessKeySecret', code: 'missingSecret' })
  } else if (/^sk-/i.test(accessKeySecret)) {
    fields.push({ field: 'accessKeySecret', code: 'looksLikeBailianKey' })
  } else if (!AK_SECRET_PATTERN.test(accessKeySecret)) {
    fields.push({ field: 'accessKeySecret', code: 'badSecretFormat' })
  }

  return {
    ok: fields.length === 0,
    fields,
    normalized: { accessKeyId, accessKeySecret },
  }
}

/** 把字段级错误整理成 { accessKeyId: code, accessKeySecret: code }，方便表单展示。 */
export function fieldsByCode(fields) {
  const out = {}
  for (const item of fields || []) {
    if (item && item.field && item.code && !(item.field in out)) out[item.field] = item.code
  }
  return out
}
