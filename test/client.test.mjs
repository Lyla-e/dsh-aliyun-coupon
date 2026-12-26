/**
 * 前端交互契约测试（静态源码断言）。
 *
 * client.js 是运行在 DSH 浏览器里的单文件模块，没有独立的 DOM 测试环境；这里用源码断言
 * 守住 0.2.0 修复的几个用户可见行为，避免后续重构时悄悄退回「只显示错误码」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('向导第 2 步可一键复制系统策略名 AliyunBSSReadOnlyAccess', () => {
  assert.match(source, /const SYSTEM_POLICY_NAME = 'AliyunBSSReadOnlyAccess'/)
  assert.match(source, /onCopy\('systemPolicyName', SYSTEM_POLICY_NAME\)/)
  assert.match(source, /copySystemPolicyName/)
  // 自定义策略（bss:QueryPrice）的复制按钮改名，避免和系统策略名混淆。
  assert.match(source, /copyPolicyName: '复制自定义策略名'/)
})

test('向导第 1 步明确写了只勾 OpenAPI 调用访问、不勾控制台访问', () => {
  assert.match(source, /只勾选「OpenAPI 调用访问」/)
  assert.match(source, /不要勾选「控制台访问」/)
  assert.match(source, /ONLY "OpenAPI call access"/)
  assert.match(source, /do not tick console access/)
})

test('百炼 sk- / STS / 明显非 LTAI 输入会在表单内即时提示，并说明区别', () => {
  assert.match(source, /code === 'looksLikeBailianKey' \|\| code === 'stsKey'/)
  assert.match(source, /'LTAI'\.startsWith\(value\)/)
  assert.match(source, /vLooksLikeBailian: '这是百炼 \/ DashScope 的 API Key（sk- 开头），不是 RAM AccessKey/)
  assert.match(source, /vStsKey: '这是 STS 临时凭证的 ID，插件需要 RAM 用户的永久 AccessKey。'/)
})

test('失败状态、本机服务不可达与已确认空态都有下一步操作', () => {
  // 无结构化 guide 时的兜底说明 / 步骤 / 控制台链接。
  assert.match(source, /fallbackWhat/)
  assert.match(source, /fallbackStep1/)
  assert.match(source, /fallbackStep2/)
  // 本机插件服务不可达时给出提示和重试按钮。
  assert.match(source, /loadFailedHint/)
  assert.match(source, /loadError \? h\('div', \{ className: 'alyc-notice alyc-notice--error', role: 'alert' \}/)
  // 已确认「没有代金券」的空态也可重试并复制诊断信息。
  assert.match(source, /emptyVerifiedTitle/)
  assert.match(source, /copyLabel\(t, copyState, 'diag', t\('copyDiag'\)\)/)
})

test('诊断复制入口标注「不含密钥」，凭据表单不渲染 Secret 的已有值', () => {
  assert.match(source, /diagnosticsTitle: '诊断信息（不含密钥）'/)
  assert.match(source, /type: opts\.type, autoComplete: 'off'/)
  assert.match(source, /form\[field\]/)
})

const css = source.match(/const CSS = `([\s\S]*?)`/)?.[1] || ''

/** 取单行 CSS 规则的声明体；多行规则请用正则直接匹配 css。 */
function cssRule(selector) {
  const line = css.split('\n').map((item) => item.trim()).find((item) => item.startsWith(`${selector}{`))
  assert.ok(line, `找不到 CSS 规则 ${selector}`)
  return line.slice(selector.length + 1, -1)
}

test('「测试并保存」主按钮使用不依赖主题变量的实色背景与白色文字', () => {
  const primary = cssRule('.alyc-btn--primary')
  assert.match(primary, /(?:^|;)background:#2563eb(?:;|$)/)
  assert.match(primary, /(?:^|;)border-color:#2563eb(?:;|$)/)
  assert.match(primary, /(?:^|;)color:#fff(?:;|$)/)
  assert.doesNotMatch(primary, /var\(/)

  const hover = cssRule('.alyc-btn--primary:hover:not(:disabled)')
  assert.match(hover, /(?:^|;)background:#1d4ed8(?:;|$)/)
  assert.match(hover, /(?:^|;)color:#fff(?:;|$)/)
  assert.doesNotMatch(hover, /var\(/)

  const active = cssRule('.alyc-btn--primary:active:not(:disabled)')
  assert.match(active, /(?:^|;)background:#1e40af(?:;|$)/)
  assert.match(active, /(?:^|;)color:#fff(?:;|$)/)

  // 禁用时通用规则会降到 .55 透明度；主按钮必须保持实色和白字可读。
  const disabled = cssRule('.alyc-btn--primary:disabled')
  assert.match(disabled, /(?:^|;)background:#1d4ed8(?:;|$)/)
  assert.match(disabled, /(?:^|;)color:#fff(?:;|$)/)
  assert.match(disabled, /(?:^|;)opacity:1(?:;|$)/)
})

test('不再使用未在深浅主题中定义的 alias 令牌；其余主题令牌均存在于两套主题', () => {
  for (const missing of ['bg-brand', 'label-on-brand', 'state-success-label', 'state-error-label']) {
    assert.ok(!source.includes(`--dsw-alias-${missing}`), `不应再使用未定义令牌 --dsw-alias-${missing}`)
  }
  const used = [...new Set([...css.matchAll(/var\(--dsw-alias-([a-z0-9-]+)/g)].map((match) => match[1]))].sort()
  assert.deepEqual(used, [
    'bg-layer-1',
    'bg-layer-2',
    'bg-layer-3',
    'border-l2',
    'border-l3',
    'interactive-bg-hover',
    'label-primary',
    'label-secondary',
    'label-tertiary',
  ])
})

test('状态与错误文字色由插件自有的浅色/深色两套变量提供，不再落到低对比度回退色', () => {
  const light = css.match(/\.alyc-page\{([^}]*)\}/)?.[1] || ''
  const dark = css.match(/body\[data-ds-dark-theme\] \.alyc-page\{([^}]*)\}/)?.[1] || ''
  const color = '(?:#[0-9a-f]{6}|rgba?\\([^)]*\\))'
  for (const name of ['ok-text', 'ok-bg', 'ok-border', 'ok-bar', 'warn-text', 'warn-bg', 'warn-border', 'err-text', 'err-border']) {
    assert.match(light, new RegExp(`--alyc-${name}:${color}`))
    assert.match(dark, new RegExp(`--alyc-${name}:${color}`))
  }
  assert.match(cssRule('.alyc-chip--available'), /color:var\(--alyc-ok-text\)/)
  assert.match(cssRule('.alyc-chip--used'), /color:var\(--alyc-warn-text\)/)
  assert.match(cssRule('.alyc-okTitle'), /color:var\(--alyc-ok-text\)/)
  assert.match(cssRule('.alyc-barFill'), /background:var\(--alyc-ok-bar\)/)
  assert.match(cssRule('.alyc-fieldErr'), /color:var\(--alyc-err-text\)/)
  assert.match(cssRule('.alyc-error'), /color:var\(--alyc-err-text\)/)
})

test('连接成功提示明确告诉用户点「测试并保存」完成保存', () => {
  assert.match(source, /testPass: '连接成功，请点「测试并保存」按钮完成保存'/)
  assert.match(source, /testPass: 'Connection successful — click "Test and save" to finish saving'/)
})

test('环境变量兜底在界面明示，提示删除本机凭证不会移除环境变量', () => {
  assert.match(source, /envSourceNotice: '当前使用的是进程环境变量 ALIYUN_ACCESS_KEY_ID \/ ALIYUN_ACCESS_KEY_SECRET；删除本机保存的凭据不会移除它们。'/)
  assert.match(source, /data\.credentialSource === 'env'/)
  assert.match(source, /t\('envSourceNotice'\)/)
  assert.match(source, /ALIYUN_ACCESS_KEY_ID \/ ALIYUN_ACCESS_KEY_SECRET\. Removing saved credentials will not remove them\./)
})

test('保存遇到临时错误且保留旧凭据时，引导标题提示稍后重试', () => {
  assert.match(source, /guideEyebrowRetryKept: '连接未通过，原有凭据保持不变；请按引导稍后重试'/)
  assert.match(source, /guideEyebrowKept: '连接未通过，新凭据未保存；原有凭据保持不变'/)
  assert.match(source, /result\.keptExisting \? \(result\.retryable \? t\('guideEyebrowRetryKept'\) : t\('guideEyebrowKept'\)\) : t\('guideEyebrowFailed'\)/)
})

test('分页不完整时界面显示数据不完整警告与已加载数量', () => {
  assert.match(source, /paginationIncomplete: '数据不完整：只加载了部分代金券，下方余额合计不是全部余额，请稍后刷新重试。'/)
  assert.match(source, /paginationIncomplete: 'Incomplete data: only some coupons were loaded\. The totals below are not your full balance — refresh again later\.'/)
  assert.match(source, /pagination\.complete === false/)
  assert.match(source, /pagination\.loadedCount/)
  assert.match(source, /paginationNotice/)
  assert.match(cssRule('.alyc-notice--warn'), /border-color:var\(--alyc-warn-border\)/)
})

test('空/失败混合时不再只怪探针：空态文案通用化，测试连接成功但有权限告警', () => {
  assert.match(source, /emptyUnverifiedText: '有券接口返回了空列表，但另一个券接口或权限探针没有通过/)
  assert.match(source, /emptyUnknownText: '有券接口返回了空列表，但另一个券接口或权限探针没有成功/)
  assert.match(source, /emptyUnverifiedText: 'One coupon API returned an empty list, but another coupon API or the permission probe did not pass/)
  assert.match(source, /emptyUnknownText: 'One coupon API returned an empty list, but another coupon API or the permission probe did not succeed/)
  assert.match(source, /result\.ok && result\.status === 'empty' && result\.emptyCheck && result\.emptyCheck\.verified !== true/)
  assert.match(source, /t\('testPassPermissionWarning'\)/)
  assert.match(source, /t\('guideEyebrowTestWarning'\)/)
})

test('所有主题变量的使用都带插件自有 fallback，浅深色均有显式值', () => {
  const aliasUses = [...css.matchAll(/var\(--dsw-alias-[a-z0-9-]+/g)]
  const withFallback = [...css.matchAll(/var\(--dsw-alias-[a-z0-9-]+,\s*var\(--alyc-([a-z0-9-]+)\)\)/g)]
  assert.ok(aliasUses.length > 0)
  assert.equal(withFallback.length, aliasUses.length, '存在没有 fallback 的 --dsw-alias-* 用法')

  const light = css.match(/(?:^|\n)\.alyc-page\{([^}]*)\}/)?.[1] || ''
  const dark = css.match(/body\[data-ds-dark-theme\] \.alyc-page\{([^}]*)\}/)?.[1] || ''
  for (const name of new Set(withFallback.map((match) => match[1]))) {
    assert.match(light, new RegExp(`--alyc-${name}:(?:#[0-9a-f]{6}|rgba?\\([^)]*\\))`), `浅色缺少 --alyc-${name}`)
    assert.match(dark, new RegExp(`--alyc-${name}:(?:#[0-9a-f]{6}|rgba?\\([^)]*\\))`), `深色缺少 --alyc-${name}`)
  }
})

test('普通按钮、输入框、链接、过期/其他 chip、代码块的 fallback 与焦点样式齐全', () => {
  assert.match(css, /\.alyc-btn\{[^}]*border:1px solid var\(--dsw-alias-border-l2,var\(--alyc-border\)\)/)
  assert.match(css, /\.alyc-btn\{[^}]*background:var\(--dsw-alias-bg-layer-1,var\(--alyc-surface\)\)/)
  assert.match(css, /\.alyc-btn\{[^}]*color:var\(--dsw-alias-label-secondary,var\(--alyc-text-2\)\)/)
  assert.match(cssRule('.alyc-btn:hover:not(:disabled)'), /background:var\(--dsw-alias-interactive-bg-hover,var\(--alyc-hover\)\)/)
  assert.match(cssRule('.alyc-btn:hover:not(:disabled)'), /color:var\(--dsw-alias-label-primary,var\(--alyc-text\)\)/)
  assert.match(cssRule('.alyc-btn:focus-visible'), /outline:2px solid var\(--alyc-focus\)/)
  assert.match(cssRule('.alyc-btn:focus-visible'), /outline-offset:2px/)

  assert.match(css, /\.alyc-input\{[^}]*border:1px solid var\(--dsw-alias-border-l2,var\(--alyc-border\)\)/)
  assert.match(css, /\.alyc-input\{[^}]*background:var\(--dsw-alias-bg-layer-1,var\(--alyc-surface\)\)/)
  assert.match(css, /\.alyc-input\{[^}]*color:var\(--dsw-alias-label-primary,var\(--alyc-text\)\)/)
  assert.match(cssRule('.alyc-input:focus-visible'), /outline:2px solid var\(--alyc-focus\)/)

  assert.match(cssRule('.alyc-link'), /color:var\(--dsw-alias-label-secondary,var\(--alyc-link\)\)/)
  assert.match(cssRule('.alyc-link'), /border-bottom:1px dashed var\(--dsw-alias-border-l3,var\(--alyc-border-strong\)\)/)
  assert.match(cssRule('.alyc-link:hover'), /color:var\(--dsw-alias-label-primary,var\(--alyc-link-hover\)\)/)
  assert.match(cssRule('.alyc-link:focus-visible'), /outline:2px solid var\(--alyc-focus\)/)

  assert.match(cssRule('.alyc-chip--expired'), /color:var\(--dsw-alias-label-secondary,var\(--alyc-neutral-text\)\)/)
  assert.match(cssRule('.alyc-chip--expired'), /background:var\(--dsw-alias-bg-layer-3,var\(--alyc-neutral-bg\)\)/)
  assert.match(cssRule('.alyc-chip--expired'), /border-color:var\(--dsw-alias-border-l2,var\(--alyc-neutral-border\)\)/)
  assert.match(cssRule('.alyc-chip--other'), /color:var\(--alyc-neutral-text\)/)
  assert.match(cssRule('.alyc-chip--other'), /background:var\(--alyc-neutral-bg\)/)
  assert.match(cssRule('.alyc-chip--other'), /border-color:var\(--alyc-neutral-border\)/)

  assert.match(css, /\.alyc-codeBlock\{[^}]*background:var\(--dsw-alias-bg-layer-3,var\(--alyc-surface-3\)\)/)
  assert.match(css, /\.alyc-codeBlock\{[^}]*color:var\(--dsw-alias-label-secondary,var\(--alyc-text-2\)\)/)
})

/** WCAG 2.x 相对亮度与对比度；只用于本文件里由插件显式定义的 #rrggbb 色值。 */
function luminance(color) {
  const channels = [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16) / 255)
  const linear = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(foreground, background) {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

test('浅色与深色下插件文字/按钮/输入/链接/chip/codeBlock 对比度达到 AA，控件边界与焦点达到 3:1', () => {
  const lightBlock = css.match(/(?:^|\n)\.alyc-page\{([^}]*)\}/)?.[1] || ''
  const darkBlock = css.match(/body\[data-ds-dark-theme\] \.alyc-page\{([^}]*)\}/)?.[1] || ''
  const parse = (block) => Object.fromEntries(
    [...block.matchAll(/--alyc-([a-z0-9-]+):(#[0-9a-f]{6})(?=;|$|\})/gm)].map((match) => [match[1], match[2]]),
  )
  const light = parse(lightBlock)
  const dark = { ...light, ...parse(darkBlock) }

  const textPairs = [
    ['text', 'surface'], ['text', 'surface-2'], ['text', 'surface-3'],
    ['text-2', 'surface'], ['text-2', 'surface-2'], ['text-2', 'surface-3'],
    ['text-3', 'surface'], ['text-3', 'surface-2'], ['text-3', 'surface-3'],
    ['link', 'surface'], ['link', 'surface-2'], ['link-hover', 'surface'], ['link-hover', 'surface-2'],
    ['neutral-text', 'neutral-bg'],
    ['focus', 'surface'], ['focus', 'surface-2'], ['focus', 'surface-3'],
  ]
  const borderPairs = [
    ['border', 'surface'], ['border', 'surface-2'], ['border', 'surface-3'],
    ['border-strong', 'surface'], ['border-strong', 'surface-2'], ['border-strong', 'surface-3'],
    ['neutral-border', 'surface'], ['neutral-border', 'surface-2'], ['neutral-border', 'surface-3'],
    ['neutral-border', 'neutral-bg'],
  ]
  for (const [theme, colors] of Object.entries({ light, dark })) {
    for (const [fg, bg] of textPairs) {
      const ratio = contrast(colors[fg], colors[bg])
      assert.ok(ratio >= 4.5, `${theme}: --alyc-${fg} on --alyc-${bg} = ${ratio.toFixed(2)} < 4.5`)
    }
    for (const [fg, bg] of borderPairs) {
      const ratio = contrast(colors[fg], colors[bg])
      assert.ok(ratio >= 3, `${theme}: --alyc-${fg} on --alyc-${bg} = ${ratio.toFixed(2)} < 3`)
    }
    for (const [fg, bg] of [['text-2', 'surface-3']]) {
      assert.ok(contrast(colors[fg], colors[bg]) >= 4.5, `${theme}: codeBlock 对比度不足`)
    }
  }
  for (const background of ['#2563eb', '#1d4ed8', '#1e40af']) {
    assert.ok(contrast('#ffffff', background) >= 4.5, `主按钮白字在 ${background} 上对比度不足`)
  }
})
