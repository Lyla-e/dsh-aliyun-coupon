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
- 「刷新」强制重查，宿主对成功结果做 60 秒缓存，避免触发接口频控。

![侧栏入口与余额概览](assets/screenshot-sidebar.png)

![余额概览](assets/screenshot-overview.png)

![更换凭证](assets/screenshot-credentials.png)

> 截图来自 0.1.0 的余额页面；0.2.0 新增的配置向导与错误引导见下文。

## 配置只读 AccessKey（0.2.0 起带向导）

插件需要一对**只读** RAM AccessKey（`LTAI…`，不是百炼的 `sk-` Key）。第一次打开页面
会直接显示三步向导；已配置后可以点右上角「更换凭证」重走一遍。

1. 打开 [RAM 控制台 → 用户](https://ram.console.aliyun.com/users)，创建一个子用户，访问方式只勾选
   「OpenAPI 调用访问」，创建后保存 AccessKey ID / Secret；
2. 给这个子用户授权系统策略 `AliyunBSSReadOnlyAccess`（只读，够用且不碰订单/支付）；
3. 把 ID / Secret 填进页面，**先点「测试连接」确认无误，再点「测试并保存」**。

保存前的检查是强制的，分三种结果：

| 保存时阿里云的回答 | 插件怎么做 |
| --- | --- |
| 查询成功，或旧接口可用 | 保存凭证并显示余额 / 空态 |
| Key 不存在（`InvalidAccessKeyId.*`）、Secret 不匹配（`SignatureDoesNotMatch`） | **不保存**，表单留在原地，告诉你哪里不对 |
| 格式正确但权限不足、限流、网络错误等 | 保存凭证，页面展示对应的修复引导；权限补好后点「重试」即可 |

### 向导里的两个权限

- **`AliyunBSSReadOnlyAccess`**：系统只读策略，能查费用与卡券。
- **`bss:QueryPrice`**（可选，按需）：`DescribeCoupon` 查「券的适用范围」时会用到价格接口；
  系统策略里不含它。遇到 `SubAccountNoQueryPricePermission` 时，向导/错误卡里会直接给出
  策略名和 JSON，可一键复制：

  ```json
  {"Version":"1","Statement":[{"Effect":"Allow","Action":["bss:QueryPrice"],"Resource":"*"}]}
  ```

### 出错时页面会显示什么

0.2.0 把阿里云的错误码翻译成「发生了什么、去哪改、怎么改」，并附上直达链接：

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
| 其他未知错误 | 查询失败 | 重试、核对控制台、复制诊断信息 |

空结果也区分三种情况，不会把「没权限」误报成「没有券」：

- 探针（`QueryAccountBalance`）成功 → 「阿里云返回：当前没有代金券」；
- 探针被拒 → 「没有查到券，但还不能确定是不是真的没有」+ 权限引导；
- 探针因限流/网络失败 → 「无法确认权限」，仍可重试或去控制台核对。

### 诊断信息

错误卡和空态上有「复制诊断信息」和可折叠的原文。内容包括插件版本、生成时间、脱敏后的
AccessKey ID（只留前缀）、每次接口尝试的动作/版本/错误码/HTTP 状态/RequestId、空列表校验
结论、最终上游消息。**AccessKey Secret 永远不会出现**（生成时强制脱敏，连上游意外回显也会被替换）。

密钥通过宿主进程的 `ctx.credentials` 写入本机凭据存储（`$DSH_HOME` 下），
浏览器只能拿到掩码后的 AccessKeyId；插件只把签名请求发给 `business.aliyuncs.com`。

也可以不用界面，直接给 DSH 进程设置环境变量 `ALIYUN_ACCESS_KEY_ID` /
`ALIYUN_ACCESS_KEY_SECRET`（凭据存储里的值优先）。

## 接口（宿主端）

所有路由只接受本机回环地址的请求；带 `X-Forwarded-For` 等代理头、或 `Origin` 不是本机的
请求一律拒绝（403）。状态变更只接受 `POST` / `DELETE`，JSON 请求体上限 64 KB。

- `GET /api/dsh-aliyun-coupon/overview[?refresh=1]` — 余额汇总与券列表。
  返回 `outcome`：`unconfigured` / `coupons` / `empty` / `no_permission` / `error`。
  失败时附 `error`（code/message/httpStatus/requestId）、`guide`（中英双语修复引导，含链接和可选策略 JSON）、
  `diagnostics`（脱敏纯文本）。成功结果缓存 60 秒，失败**不缓存**（补完权限点重试立即生效）。
- `POST /api/dsh-aliyun-coupon/credentials/test` — 只验证不保存；返回 `ok`、`source`、`fallback`、
  失败时的 `error`/`guide`、`attempts`、`diagnostics`。格式错误返回 400 + `validation.fields`。
- `POST /api/dsh-aliyun-coupon/credentials` — 先验证再保存；除 Key 不存在/签名错误外都会写入凭据存储，
  响应里的 `saved` 告诉前端是否已保存。
- `DELETE /api/dsh-aliyun-coupon/credentials` — 删除本机凭证并清缓存。

## 目录结构

```
index.js            宿主插件：签名、调用阿里云、路由、缓存
client.js           浏览器插件：侧栏入口、余额页、配置向导、错误引导
lib/validate.js     凭据格式校验（与前端同一套规则）
lib/query.js        接口编排：DescribeCoupon → QueryCashCoupons → 权限探针
lib/diagnose.js     错误分类、修复引导、脱敏与诊断文本
test/*.test.mjs     node --test 单测与路由流程测试（全部用假数据，不联网）
```

运行测试（需要 Node 22+，测试不访问真实阿里云）：

```sh
node --test "test/*.test.mjs"
```

## 已知限制

- 只读查询，不能领取、核销或修改任何卡券；
- 只显示费用中心「卡券」页可见的代金券/满减券，不包含储值卡、资源包；
- 部分券的适用范围需要 `bss:QueryPrice`，系统策略 `AliyunBSSReadOnlyAccess` 不含它；
- 结果缓存 60 秒，刚领的券可能需要点一次「刷新」才出现；
- Key 是否有效、是否有权限只能由阿里云回答；插件在本地只做格式检查（例如把 `sk-` 开头的百炼 Key 拦下）。
