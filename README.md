# dsh-aliyun-coupon

在 DeepSeek Harness 左侧边栏加一个「阿里云代金券」页面，显示账号里代金券/抵用券的
剩余余额、面额、已抵扣金额和到期时间。

数据来自阿里云官方 **BSS OpenAPI**（费用中心）的只读接口：

1. `DescribeCoupon`（2023-09-30，新费用中心「卡券」页同源数据）——首选，带 `RemainAmount`；
2. `QueryCashCoupons`（2017-12-14）——新接口为空或被拒时自动回退。

## 界面

- 左侧边栏入口「阿里云代金券」，点开进入页面；
- 顶部三张卡片：剩余可用、券面合计（含已抵扣）、最近到期；
- 每张券一行：剩余/面额、进度条、状态（可用 / 已过期 / 已用完）、券号（脱敏）、有效期、适用产品；
- `DescribeCoupon` 按 `TotalCount` 自动翻页取全（不再只取第一页 50 张）；「刷新」强制重查（5 秒内重复点击复用上次结果），宿主对成功结果做 60 秒缓存，避免触发接口频控。

![侧栏入口与余额概览](assets/screenshot-sidebar.png)

![余额概览](assets/screenshot-overview.png)

> 以上两张截图来自 0.1.0。0.2.0 新增的三步向导、即时校验、错误引导卡与空态截图见文末「待补截图」。

## 配置只读 AccessKey（0.2.0）

> ⚠️ **明确警告：不要使用阿里云主账号（根账号）的 AccessKey。**
> 主账号 AccessKey 拥有账号内全部资源的完全控制权，一旦泄露风险极大，而且主账号往往缺少
> `bss:QueryPrice` 等细粒度权限。请始终为本插件创建一个**专用的 RAM 子用户**，只授予只读策略。
> 另外，百炼 / DashScope 的 `sk-` API Key、STS 临时凭证 `STS.…` **都不是** RAM AccessKey，不能填在这里。

插件需要一对**只读** RAM AccessKey（`LTAI…`）。第一次打开页面会直接显示三步向导；已配置后
可以点右上角「更换凭证」重走一遍。向导里的 AccessKey ID 以 `LTAI` 开头；填成 `sk-…`、`STS.…`
或其它内容时，输入框下方会**立即**给出对应说明并拦住请求，不会发出一次注定失败的调用。

### 第 1 步：创建专用 RAM 子用户，只开 OpenAPI 访问

1. 打开 [RAM 控制台 → 用户](https://ram.console.aliyun.com/users) → **创建用户**，登录名建议填 `dsh-coupon-readonly`；
2. 「访问方式」**只勾选「OpenAPI 调用访问」**（即「使用永久 AccessKey 访问」），**不要勾选「控制台访问」**；
3. 创建完成后复制 **AccessKey ID** 和 **AccessKey Secret**（Secret 只显示这一次，请用粘贴而不是手输）。

【截图待补：0.2.0 向导第 1 步 —— 创建 RAM 用户与访问方式勾选】

### 第 2 步：只授予只读权限 `AliyunBSSReadOnlyAccess`

1. 回到 [RAM 用户管理](https://ram.console.aliyun.com/users)，点开刚创建的子用户 → **权限管理 → 新增授权**；
2. 在系统策略里搜索 `AliyunBSSReadOnlyAccess`（只读查看费用与卡券，不含订单/支付等写权限）；
3. 向导第 2 步会把策略名展示出来，并提供 **「复制系统策略名」** 按钮；也可以打开 [RAM 权限策略列表](https://ram.console.aliyun.com/policies) 核对策略说明；
4. 授权保存后即可。权限变更一般即时生效，极少数情况需要等一两分钟再点「测试连接」。

**可选的补充权限**：`DescribeCoupon` 查询「券的适用范围」时会用到价格接口，而系统策略
`AliyunBSSReadOnlyAccess` 不含 `bss:QueryPrice`。遇到 `SubAccountNoQueryPricePermission` 时，
向导和错误卡里会给出自定义策略 JSON，可一键复制：

```json
{"Version":"1","Statement":[{"Effect":"Allow","Action":["bss:QueryPrice"],"Resource":"*"}]}
```

在 [RAM 权限策略列表](https://ram.console.aliyun.com/policies) 点「创建权限策略 → 脚本编辑」，粘贴上面的
JSON，命名为 `dsh-aliyun-coupon-query-price`，再授权给同一个子用户。在补好之前，插件会自动回退到旧版
`QueryCashCoupons` 接口；旧接口也取不到时才会停在引导页。

【截图待补：0.2.0 向导第 2 步 —— 复制系统策略名 `AliyunBSSReadOnlyAccess` 与用户新增授权入口】

### 第 3 步：填入 AccessKey，先「测试连接」再「测试并保存」

把 AccessKey ID / Secret 粘贴到页面表单，**先点「测试连接」确认无误，再点「测试并保存」**。
「测试连接」只调用最小只读接口验证并返回诊断信息，不写入任何凭据；「测试并保存」会先验证再保存。
保存成功后会立即重新查询一次余额。

![更换凭证（0.1.0 旧版表单，0.2.0 起同一位置有测试连接/测试并保存/删除本机凭证）](assets/screenshot-credentials.png)

> 表单下方会显示即时校验结果；「测试连接」返回的引导卡会展示接口来源、下一步操作和错误码说明。

保存前的检查是强制的，分三种结果：

| 保存时阿里云的回答 | 插件怎么做 |
| --- | --- |
| 查询成功，或旧接口可用 | 保存凭证并显示余额 / 空态 |
| Key 不存在（`InvalidAccessKeyId.*`）、Secret 不匹配（`SignatureDoesNotMatch`） | **不保存**，表单留在原地，告诉你哪里不对 |
| 格式正确但权限不足、限流、网络错误等 | 保存凭证，页面展示对应的修复引导；权限补好后点「重试」即可 |

### 出错时页面会显示什么

0.2.0 把阿里云的错误码翻译成「发生了什么、去哪改、怎么改」，并附上直达链接；
对没有结构化引导的意外错误也给出兜底说明和重试操作：

| 情况 | 页面标题（中文） | 引导要点 |
| --- | --- | --- |
| AccessKey ID 不存在 / 被删除 | 阿里云找不到这个 AccessKey ID | RAM 控制台核对或新建 AccessKey；不是百炼 `sk-` Key |
| Secret 不匹配 | AccessKey Secret 不匹配 | 重新复制 Secret 或新建一对；用粘贴不要手输 |
| 子用户没有权限 | 子用户还没有查询代金券的权限 | 新增授权 `AliyunBSSReadOnlyAccess`，账号级别 |
| 缺价格接口权限 | 还缺一个折扣查询权限（bss:QueryPrice） | 复制策略 JSON → 创建自定义策略 → 授权后重试 |
| 主账号缺 QueryPrice | 账号本身没有价格查询权限 | 在费用中心开通或提工单 |
| 被限流 | 请求太频繁 | 等 30–60 秒再重试 |
| 接口未开通 | 费用中心接口未开通 | 去开通费用中心 |
| 网络错误 / 超时 | 无法连接阿里云 | 检查网络或代理 |
| 阿里云服务异常 | 阿里云服务暂时异常 | 等 30 秒重试，可复制诊断信息 |
| 其他未知错误 / 本机服务异常 | 查询失败 / 操作没有成功 | 重试、核对控制台、复制诊断信息反馈 |

空结果也区分三种情况，不会把「没权限」误报成「没有券」：

- 探针（`QueryAccountBalance`）成功 → 「阿里云返回：当前没有代金券」，附「重试」与「复制诊断信息」；
- 探针被拒 → 「没有查到券，但还不能确定是不是真的没有」+ 权限引导；
- 探针因限流/网络失败 → 「无法确认权限」，仍可重试、看控制台或复制诊断信息。

本机插件服务连不上时（`/overview` 无响应或返回非 JSON），页面会说明「无法连接本机插件服务」并给出
「确认 DSH 正在运行且插件已启用」的提示和**重试按钮**，不会只留一行错误。

### 诊断信息

错误卡和空态上有「复制诊断信息」和可折叠的原文。内容包括插件版本、生成时间、脱敏后的
AccessKey ID（只留前缀与后四位）、每次接口尝试的动作/版本/错误码/HTTP 状态/RequestId、空列表校验
结论、最终上游消息。**AccessKey Secret 永远不会出现**（生成时强制脱敏，连上游意外回显也会被替换）。

密钥通过宿主进程的 `ctx.credentials` 写入本机凭据存储（`$DSH_HOME` 下），
浏览器只能拿到掩码后的 AccessKeyId；插件只把签名请求发给 `business.aliyuncs.com`。

也可以不用界面，直接给 DSH 进程设置环境变量 `ALIYUN_ACCESS_KEY_ID` /
`ALIYUN_ACCESS_KEY_SECRET`（凭据存储里的值优先；存储为空时整对使用环境变量，界面会标明「环境变量」来源。
删除本机凭证不会清除进程环境变量，只要环境变量还在就仍会显示已配置）。

## FAQ：配置完了还是看不到余额？

按页面提示对号入座；每种情况都可以先点「测试连接」拿诊断信息，再按对应办法处理。

1. **提示 AccessKey 不存在 / Secret 不匹配 / 填的是 `sk-` 开头**
   - 原因：复制不完整、混入空格/引号，把百炼 API Key 或 STS 临时凭证填进了 RAM AccessKey 栏，或子用户的 AccessKey 已被禁用/删除。
   - 解决：到 RAM 用户详情重新创建 AccessKey，整段复制粘贴；`sk-` 是百炼 Key，不是这里的凭据。修好后点「重试」或重新「测试并保存」。
2. **提示「子用户还没有查询代金券的权限」（`NoPermission` / `Forbidden`）**
   - 原因：子用户没有授予 `AliyunBSSReadOnlyAccess`，或授权给了错误的用户/主账号，或策略刚授权还没生效。
   - 解决：RAM 用户 → 权限管理 → 新增授权，搜索并添加 `AliyunBSSReadOnlyAccess`（系统策略），等待一两分钟后点「重试」；不要改用主账号 AccessKey。
3. **提示缺 `bss:QueryPrice` 或 `SubAccountNoQueryPricePermission`**
   - 原因：`AliyunBSSReadOnlyAccess` 不含价格接口，新接口查「券的适用范围」被拒，旧接口也拿不到数据。
   - 解决：复制错误卡里的策略 JSON，在 RAM 权限策略里新建自定义策略（只含 `bss:QueryPrice`）并授权给同一个子用户，然后点「重试」；在这之前旧接口可用时页面仍会显示券。
4. **页面说「当前没有代金券」，但控制台里确实有券**
   - 原因：新领的券有几分钟同步延迟；或者两个券接口都返回了空列表、权限探针又被拒（页面会显示「还不能确定是不是真的没有」）；或者控制台里的资源包/储值卡不属于代金券。
   - 解决：看页面空态属于哪一种：若提示权限未确认，按引导补 `AliyunBSSReadOnlyAccess`；若已确认「当前没有代金券」，稍后点「刷新」，并打开 [阿里云卡券页面](https://usercenter2.aliyun.com/coupons) 核对是否同一账号、同一币种。只读查询不会领取或改变任何券。
5. **连不上 / 被限流 / 提示未开通费用中心**
   - 原因：本机代理或网络不通、连续刷新触发 `Throttling`、账号未开通费用中心或 BSS 服务，或 DSH 插件服务异常。
   - 解决：检查网络/代理后重试；限流时等 30–60 秒再点「重试」（成功结果缓存 60 秒，别连续点刷新）；未开通则到阿里云费用中心按提示开通；页面显示「无法连接本机插件服务」时确认 DSH 正在运行且插件已启用。仍无法解决就点「复制诊断信息」反馈（不含 Secret）。

诊断里的 AccessKey 前缀、接口动作、错误码和 RequestId 足以定位大部分问题；**请不要把 Secret 贴到群里**。

## 接口（宿主端）

所有路由只接受本机回环地址的请求；带 `X-Forwarded-For` 等代理头、或 `Origin` 不是本机的
请求一律拒绝（403）。状态变更只接受 `POST` / `DELETE`，JSON 请求体上限 64 KB。

- `GET /api/dsh-aliyun-coupon/overview[?refresh=1]` — 余额汇总与券列表。
  返回 `outcome`：`unconfigured` / `coupons` / `empty` / `no_permission` / `error`。
  失败时附 `error`（code/message/httpStatus/requestId）、`guide`（中英双语修复引导，含链接和可选策略 JSON）、
  `diagnostics`（脱敏纯文本）。成功结果按「掩码 AccessKeyId + 凭据指纹」缓存 60 秒，凭据变化立即失效；
  失败**不缓存**（补完权限点重试立即生效）。`refresh=1` 有 5 秒最小间隔，并发查询合并为一次上游请求。
- `POST /api/dsh-aliyun-coupon/credentials/test` — 只验证不保存；返回 `ok`、`source`、`fallback`、
  失败时的 `error`/`guide`、`attempts`、`diagnostics`。格式错误返回 400 + `validation.fields`。
- `POST /api/dsh-aliyun-coupon/credentials` — 先验证再保存；只有验证通过或「权限不足」（说明 Key 本身有效）
  才写入凭据存储，网络错误/限流/上游 5xx/未知错误保留旧凭证并提示重试。两步写入失败会回滚并如实返回
  `partial` / `rolledBack`；响应里的 `saved` 告诉前端是否已保存。
- `DELETE /api/dsh-aliyun-coupon/credentials` — 删除本机凭证并清缓存。

## 目录结构

```
index.js            宿主插件：签名、调用阿里云、路由、缓存
client.js           浏览器插件：侧栏入口、余额页、配置向导、错误引导
lib/validate.js     凭据格式校验（与前端同一套规则）
lib/query.js        接口编排：DescribeCoupon → QueryCashCoupons → 权限探针
lib/diagnose.js     错误分类、修复引导、脱敏与诊断文本
test/*.test.mjs     node --test 单测与路由流程测试（全部用假数据，不联网）
CHANGELOG.md        版本变更与 release notes 草稿
```

运行测试（需要 Node 22+，测试不访问真实阿里云）：

```sh
npm test
# 等价于：node --test "test/*.test.mjs"
```

## 已知限制

- 只读查询，不能领取、核销或修改任何卡券；
- 只显示费用中心「卡券」页可见的代金券/满减券，不包含储值卡、资源包；
- 部分券的适用范围需要 `bss:QueryPrice`，系统策略 `AliyunBSSReadOnlyAccess` 不含它；
- 结果缓存 60 秒，刚领的券可能需要点一次「刷新」才出现；
- Key 是否有效、是否有权限只能由阿里云回答；插件在本地只做格式检查（例如把 `sk-` 开头的百炼 Key 拦下）。

## 待补截图（0.2.0）

现有 `assets/` 里的三张图来自 0.1.0，能说明入口、余额和表单位置，但拍不到 0.2.0 的新交互。
以下截图需要在真机配置流程中补拍（真实界面已实现，但因为本机当前没有可用的阿里云 AccessKey，
暂时无法在不暴露真实账号信息的情况下拍到完整的成功/失败界面）：

- [ ] 向导第 1 步：创建 RAM 用户时只勾 OpenAPI 调用访问；
- [ ] 向导第 2 步：展示并可一键复制系统策略名 `AliyunBSSReadOnlyAccess`；
- [ ] 表单即时校验：输入 `sk-` 百炼 Key 时立刻出现的说明；
- [ ] 「测试连接」成功的提示，以及失败时的错误引导卡（脱敏后）；
- [ ] 空态「当前没有代金券」与「还不能确定是不是真的没有」的对比；
- [ ] 「无法连接本机插件服务」+ 重试按钮的状态。

补拍时请使用占位账号并打码 AccessKey 与券号，不要拍到 Secret。
