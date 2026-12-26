/**
 * 安全红线回归测试（静态约束 + 路由行为在 routes.test.mjs）。
 * 只读接口集合、唯一出网主机、回环地址解析和浏览器相对路径请求都在这里锁住。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const indexSource = read('index.js')
const clientSource = read('client.js')
const querySource = read('lib/query.js')

test('宿主只有一处出网 fetch，固定发往 https://business.aliyuncs.com', () => {
  assert.match(indexSource, /const API_HOST = 'business\.aliyuncs\.com'/)
  const fetchCalls = indexSource.match(/\bfetch\(/g) || []
  assert.equal(fetchCalls.length, 1, 'index.js 中只允许一处 fetch')
  assert.match(indexSource, /const url = `https:\/\/\$\{API_HOST\}\/\?/)
  // https 模板 1 处；http 仅 1 处，用于解析 req.url 的本机基准地址，不发起请求。
  assert.equal((indexSource.match(/https?:\/\//g) || []).length, 2)
  assert.match(indexSource, /new URL\(req\.url \|\| '\/', 'http:\/\/127\.0\.0\.1'\)/)
  // 浏览器端只会请求同源相对路径 `${API}` 和阿里云控制台链接。
  assert.ok(!/fetch\(\s*['"`]https?:/.test(clientSource), 'client.js 不应直接请求绝对地址')
})

test('只读：调用的阿里云接口只有三个查询类 Action，没有任何写操作', () => {
  const actions = [...querySource.matchAll(/action: '([A-Za-z]+)'/g)].map(match => match[1])
  assert.deepEqual([...new Set(actions)].sort(), ['DescribeCoupon', 'QueryAccountBalance', 'QueryCashCoupons'])
  assert.match(indexSource, /fetch\(url, \{ signal: AbortSignal\.timeout\(15_000\), redirect: 'error' \}\)/, '调用阿里云只使用默认 GET，且不跟随重定向')
  assert.match(indexSource, /MAX_RESPONSE_BYTES = 2 \* 1024 \* 1024/, '响应读取必须有明确的大小上限')
})

test('诊断与响应脱敏契约由 diagnose/routes 测试守护，README 明确警告不要用主账号 AccessKey', () => {
  const readme = read('README.md')
  assert.match(readme, /不要使用阿里云主账号（根账号）的 AccessKey/)
  assert.match(readme, /只勾选「OpenAPI 调用访问」/)
  assert.match(readme, /复制系统策略名/)
  assert.match(readme, /## FAQ：配置完了还是看不到余额？/)
  assert.match(readme, /待补截图/)
})

test('路由级 InternalError 统一走 sanitizeError，不直接拼接原始 error.message', () => {
  assert.equal((indexSource.match(/code: 'InternalError'/g) || []).length, 1, 'InternalError 只应在统一脱敏入口里构造')
  assert.match(indexSource, /function internalError\(error[\s\S]*?sanitizeError\(/)
  assert.equal((indexSource.match(/internalError\(error/g) || []).length >= 3, true, 'overview / credentials/test / credentials 的 catch 都要走统一入口')
  assert.match(querySource, /toErrorInfo\(error, spec\.action, \{ accessKeyId, accessKeySecret \}\)/)
})
