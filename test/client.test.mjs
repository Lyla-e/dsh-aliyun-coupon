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
