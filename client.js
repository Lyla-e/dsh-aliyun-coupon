/**
 * dsh-aliyun-coupon — 浏览器端：左侧边栏入口 + 代金券余额页面。
 *
 * 页面逻辑：先查余额；如果是关键错误（Key 不对、签名错、没权限、没开通……），
 * 不直接只显示一串错误码，而是告诉用户「发生了什么、去哪里改、改完点重试」，
 * 并提供不含密钥的诊断信息方便求助。
 */
window.__ModuleLoader__.load({
  id: 'dsh-aliyun-coupon',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'aliyunCoupon'
    const PANEL_ID = 'aliyun-coupon'
    const API = '/api/dsh-aliyun-coupon'
    const POLICY_NAME = 'dsh-aliyun-coupon-query-price'
    const SYSTEM_POLICY_NAME = 'AliyunBSSReadOnlyAccess'
    const POLICY_JSON = '{"Version":"1","Statement":[{"Effect":"Allow","Action":["bss:QueryPrice"],"Resource":"*"}]}'
    const CONSOLE_COUPONS = 'https://usercenter2.aliyun.com/coupons'
    const CONSOLE_RAM_USERS = 'https://ram.console.aliyun.com/users'
    const CONSOLE_RAM_POLICIES = 'https://ram.console.aliyun.com/policies'

    const zh = {
      panel: '阿里云代金券',
      title: '阿里云代金券',
      subtitle: '只读查询阿里云费用中心的代金券与抵用券余额。',
      refresh: '刷新',
      refreshing: '刷新中…',
      updatedAt: '更新于',
      source: '数据源',
      cached: '（缓存）',
      credential: 'AccessKey',
      envSourceNotice: '当前使用的是进程环境变量 ALIYUN_ACCESS_KEY_ID / ALIYUN_ACCESS_KEY_SECRET；删除本机保存的凭据不会移除它们。',
      paginationIncomplete: '数据不完整：只加载了部分代金券，下方余额合计不是全部余额，请稍后刷新重试。',
      settings: '更换凭证',
      hideSettings: '收起',
      consoleLink: '在阿里云控制台查看卡券',
      footnote: '数据来自阿里云 BSS OpenAPI，只读；凭证保存在本机，不会发送到除阿里云以外的任何地方。',
      loadingText: '正在查询阿里云…',
      loadFailed: '无法连接本机插件服务',
      loadFailedHint: '请确认 DSH 正在运行且「阿里云代金券」插件已启用，然后点「重试」。',
      retry: '重试',
      errorTitle: '查询失败',
      permEyebrow: '凭证已保存，但当前没有权限',
      copyDiag: '复制诊断信息',
      copied: '已复制',
      copyFailed: '复制失败，请手动选择文本复制',
      diagnosticsTitle: '诊断信息（不含密钥）',
      rawError: '原始错误',
      fallbackWhat: '本机插件服务或阿里云返回了未预料到的错误。请先重试；如果仍然失败，可以复制诊断信息反馈给插件维护者。',
      fallbackStep1: '点「重试」再查询一次。',
      fallbackStep2: '仍失败时，复制诊断信息反馈；若页面没有诊断信息，请确认 DSH 正在运行后重试。',
      credentialErrorHint: '请按上面的提示处理后重试；如果问题持续，请确认 DSH 正在运行。',
      guideEyebrowFailed: '连接未通过，尚未保存',
      guideEyebrowSavedFailed: '已保存，但查询没有成功',
      guideEyebrowTestWarning: '连接成功，但权限不足可能让查询结果不准确',
      guideEyebrowRetryKept: '连接未通过，原有凭据保持不变；请按引导稍后重试',
      guideEyebrowKept: '连接未通过，新凭据未保存；原有凭据保持不变',
      akId: 'AccessKey ID',
      akSecret: 'AccessKey Secret',
      akPlaceholderId: 'LTAI…',
      akPlaceholderSecret: '只保存在本机，保存后不再显示',
      akIdHint: '以 LTAI 开头，在 RAM 控制台的用户详情里创建',
      test: '测试连接',
      testing: '测试中…',
      save: '测试并保存',
      saving: '保存中…',
      cancel: '取消',
      remove: '删除本机凭证',
      removeConfirm: '再点一次确认删除',
      removing: '删除中…',
      editNote: '修改后先点「测试连接」确认无误，再点「测试并保存」。保存成功后会重新查询余额。',
      setupTitle: '先配置只读 AccessKey',
      wizardIntro: '本插件用一对只读 RAM AccessKey（子用户的）查询阿里云优惠券。按下面三步准备：密钥只保存在这台电脑的 DSH 凭据存储里，浏览器只会看到打码后的 AccessKey ID。',
      w1Title: '1. 创建一个专用的 RAM 用户',
      w1Text: '打开 RAM 用户管理 → 创建用户 → 访问方式只勾选「OpenAPI 调用访问」（即使用永久 AccessKey 访问），不要勾选「控制台访问」；创建后复制 AccessKey ID 和 Secret。',
      w1Link: '打开 RAM 用户管理',
      w2Title: '2. 只授予只读权限',
      w2Text: '给这个子用户授予系统策略 AliyunBSSReadOnlyAccess（只读查看费用与卡券）。不要使用主账号的 AccessKey。',
      w2Link: '打开 RAM 用户管理',
      w2PolicyLink: '查看 RAM 权限策略',
      w2PolicyNameLabel: '要授权的系统策略名',
      w2PolicyNameHint: '复制后在 RAM 用户详情的「权限管理 → 新增授权」里搜索这个策略名并添加。',
      copySystemPolicyName: '复制系统策略名',
      w2PolicyTitle: '补充：查询券的适用范围需要价格接口',
      w2PolicyText: '如果之后提示「没有权限调用价格接口」，给这个子用户再加一条自定义策略（只含 bss:QueryPrice 这一个只读操作）：',
      policyNameLabel: '策略名称',
      copyPolicy: '复制策略 JSON',
      copyPolicyName: '复制自定义策略名',
      w3Title: '3. 填入 AccessKey，先测试再保存',
      wizardTip: '注意：sk- 开头的是百炼 / DashScope 的 API Key，不是 RAM AccessKey，不能填在这里。',
      vMissingId: '请填写 AccessKey ID',
      vMissingSecret: '请填写 AccessKey Secret',
      vLooksLikeBailian: '这是百炼 / DashScope 的 API Key（sk- 开头），不是 RAM AccessKey。请在 RAM 控制台重新创建 AccessKey。',
      vStsKey: '这是 STS 临时凭证的 ID，插件需要 RAM 用户的永久 AccessKey。',
      vBadIdPrefix: 'AccessKey ID 应以 LTAI 开头，请确认没有填错或漏复制。',
      vBadIdFormat: 'AccessKey ID 格式不对：应以 LTAI 开头，只含字母数字，长度约 12–30 位。',
      vBadSecretFormat: 'AccessKey Secret 只含字母数字，长度 16–64 位；请确认没有多余空格或引号。',
      vGeneric: '请检查填写的内容',
      testPass: '连接成功，请点「测试并保存」按钮完成保存',
      testPassPrimary: 'DescribeCoupon 接口可用。',
      testPassFallback: '新接口 DescribeCoupon 没有返回数据，但备用接口 QueryCashCoupons 可用。',
      testPassWarning: '凭证可用，但查询结果可能不完整',
      testPassPermissionWarning: '部分券接口或权限探针被拒绝，空列表可能是权限不足造成的。请按下面的引导补权限。',
      testPassUnknownWarning: '部分券接口或权限探针没有成功（可能被限流或网络问题），暂时无法确认是否真的没有券。',
      summaryRemaining: '剩余可用',
      summaryFace: '券面合计',
      summaryUsed: '已抵扣',
      summaryAvailable: '可用券',
      nextExpiry: '最近到期',
      noExpiry: '无到期时间',
      couponsTitle: '券明细',
      statusAvailable: '可用',
      statusExpired: '已过期',
      statusUsed: '已用完',
      statusOther: '其他',
      expires: '有效期至',
      permanent: '长期有效',
      emptyVerifiedTitle: '阿里云返回：当前没有代金券',
      emptyVerifiedText: '查询接口调用成功，但只返回了空列表。刚领取的券可能有几分钟延迟；如果控制台里显示有券，稍后刷新再试。',
      emptyUnverifiedTitle: '没有查到券，但还不能确定是不是真的没有',
      emptyUnverifiedText: '有券接口返回了空列表，但另一个券接口或权限探针没有通过，所以可能是凭证权限不足，让阿里云「静默」返回了空列表。请按下面的提示补权限，再点重试。',
      emptyUnknownTitle: '没有查到券，而且暂时无法确认权限',
      emptyUnknownText: '有券接口返回了空列表，但另一个券接口或权限探针没有成功（可能被限流、网络问题或其它错误）。这不代表真的没有券；请重试，或到阿里云卡券页面核对。',
      openCoupons: '打开阿里云优惠券页面',
    }

    const en = {
      panel: 'Alibaba Cloud coupons',
      title: 'Alibaba Cloud coupons',
      subtitle: 'Read-only balance of Alibaba Cloud vouchers and coupons.',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      updatedAt: 'Updated',
      source: 'Source',
      cached: '(cached)',
      credential: 'AccessKey',
      envSourceNotice: 'Currently using the process environment variables ALIYUN_ACCESS_KEY_ID / ALIYUN_ACCESS_KEY_SECRET. Removing saved credentials will not remove them.',
      paginationIncomplete: 'Incomplete data: only some coupons were loaded. The totals below are not your full balance — refresh again later.',
      settings: 'Change credentials',
      hideSettings: 'Hide',
      consoleLink: 'Open the coupon page in the Alibaba Cloud console',
      footnote: 'Data comes from the read-only Alibaba Cloud BSS OpenAPI. Credentials stay on this machine and are never sent anywhere except Alibaba Cloud.',
      loadingText: 'Querying Alibaba Cloud…',
      loadFailed: 'Cannot reach the local plugin service',
      loadFailedHint: 'Make sure DSH is running and the Alibaba Cloud Coupons plugin is enabled, then click Retry.',
      retry: 'Retry',
      errorTitle: 'Query failed',
      permEyebrow: 'Credentials are saved, but access was denied',
      copyDiag: 'Copy diagnostics',
      copied: 'Copied',
      copyFailed: 'Copy failed — select the text and copy it manually',
      diagnosticsTitle: 'Diagnostics (no secrets)',
      rawError: 'Raw error',
      fallbackWhat: 'The local plugin service or Alibaba Cloud returned an unexpected error. Retry first; if it keeps failing, copy the diagnostics and send them to the plugin maintainer.',
      fallbackStep1: 'Click Retry to query once more.',
      fallbackStep2: 'Still failing? Copy the diagnostics and report them; if none are shown, confirm DSH is running and retry.',
      credentialErrorHint: 'Fix the problem above and retry; if it persists, confirm DSH is running.',
      guideEyebrowFailed: 'Connection failed — nothing was saved',
      guideEyebrowSavedFailed: 'Saved, but the query did not succeed',
      guideEyebrowTestWarning: 'Connected, but missing permissions may make the result inaccurate',
      guideEyebrowRetryKept: 'Connection check failed; existing credentials were kept. Follow the steps and retry later.',
      guideEyebrowKept: 'Connection check failed; the new credentials were not saved and existing credentials were kept.',
      akId: 'AccessKey ID',
      akSecret: 'AccessKey Secret',
      akPlaceholderId: 'LTAI…',
      akPlaceholderSecret: 'Stored locally; never shown again after saving',
      akIdHint: 'Starts with LTAI — create it under a RAM user.',
      test: 'Test connection',
      testing: 'Testing…',
      save: 'Test and save',
      saving: 'Saving…',
      cancel: 'Cancel',
      remove: 'Remove local credentials',
      removeConfirm: 'Click again to confirm removal',
      removing: 'Removing…',
      editNote: 'After editing, click "Test connection" first, then "Test and save". Saving reloads the balance.',
      setupTitle: 'Configure a read-only AccessKey first',
      wizardIntro: 'This plugin queries Alibaba Cloud coupons with a read-only RAM AccessKey pair of a sub-user. Follow the three steps below. The secret is stored only in the local DSH credential store on this machine; the browser only ever sees a masked AccessKey ID.',
      w1Title: '1. Create a dedicated RAM user',
      w1Text: 'Open RAM user management → Create user → under Access Mode tick ONLY "OpenAPI call access" (Use permanent AccessKey to access OpenAPI); do not tick console access. Then copy the AccessKey ID and Secret.',
      w1Link: 'Open RAM user management',
      w2Title: '2. Grant read-only permission only',
      w2Text: 'Grant this sub-user the system policy AliyunBSSReadOnlyAccess (read-only view of bills and coupons). Do not use the root account AccessKey.',
      w2Link: 'Open RAM user management',
      w2PolicyLink: 'View RAM policies',
      w2PolicyNameLabel: 'System policy to grant',
      w2PolicyNameHint: 'After copying, open the RAM user → Permissions → Add permissions, search for this policy name and add it.',
      copySystemPolicyName: 'Copy system policy name',
      w2PolicyTitle: 'Optional: the price API is needed to look up where coupons apply',
      w2PolicyText: 'If you later see a "no permission to call the price API" error, add this custom policy (only the single read-only action bss:QueryPrice) to the sub-user:',
      policyNameLabel: 'Policy name',
      copyPolicy: 'Copy policy JSON',
      copyPolicyName: 'Copy custom policy name',
      w3Title: '3. Enter the AccessKey, test it, then save',
      wizardTip: 'Note: an API Key starting with sk- is a Model Studio / DashScope key, not a RAM AccessKey. It cannot be used here.',
      vMissingId: 'Enter the AccessKey ID',
      vMissingSecret: 'Enter the AccessKey Secret',
      vLooksLikeBailian: 'This is a Model Studio / DashScope API Key (starts with sk-), not a RAM AccessKey. Create an AccessKey in the RAM console instead.',
      vStsKey: 'This is an STS temporary credential ID. The plugin needs a RAM user\'s permanent AccessKey.',
      vBadIdPrefix: 'An AccessKey ID should start with LTAI — check for typos or a partial paste.',
      vBadIdFormat: 'AccessKey ID format looks wrong: it should start with LTAI, contain letters/digits only, about 12–30 characters.',
      vBadSecretFormat: 'AccessKey Secret should contain letters/digits only, 16–64 characters; check for extra spaces or quotes.',
      vGeneric: 'Please check this field',
      testPass: 'Connection successful — click "Test and save" to finish saving',
      testPassPrimary: 'The DescribeCoupon API is reachable.',
      testPassFallback: 'DescribeCoupon returned no data, but the fallback QueryCashCoupons API works.',
      testPassWarning: 'Credentials work, but the result may be incomplete',
      testPassPermissionWarning: 'A coupon API or the permission probe was denied, so missing permissions may explain the empty list. Follow the guide below to grant access.',
      testPassUnknownWarning: 'A coupon API or the permission probe did not succeed (rate limit or network?). We cannot yet confirm whether you really have no coupons.',
      summaryRemaining: 'Remaining',
      summaryFace: 'Face value',
      summaryUsed: 'Used',
      summaryAvailable: 'Usable coupons',
      nextExpiry: 'Next expiry',
      noExpiry: 'No expiry',
      couponsTitle: 'Coupons',
      statusAvailable: 'Usable',
      statusExpired: 'Expired',
      statusUsed: 'Used up',
      statusOther: 'Other',
      expires: 'Valid until',
      permanent: 'No expiry',
      emptyVerifiedTitle: 'Alibaba Cloud says: no coupons right now',
      emptyVerifiedText: 'The query succeeded but returned an empty list. A newly granted coupon can take a few minutes; if the console shows one, refresh again shortly.',
      emptyUnverifiedTitle: 'No coupons were found, but we cannot be sure there are none',
      emptyUnverifiedText: 'One coupon API returned an empty list, but another coupon API or the permission probe did not pass, so missing permissions may have made Alibaba Cloud silently return an empty list. Fix the permission below, then click Retry.',
      emptyUnknownTitle: 'No coupons were found, and permissions could not be confirmed',
      emptyUnknownText: 'One coupon API returned an empty list, but another coupon API or the permission probe did not succeed (rate limit, network, or another error). This does not prove you have no coupons; retry, or check the Alibaba Cloud coupon page.',
      openCoupons: 'Open the Alibaba Cloud coupons page',
    }

    const CSS = `
.alyc-page{box-sizing:border-box;height:100%;min-height:0;overflow:auto;display:flex;flex-direction:column;
  /* Plugin-owned status colors with explicit light/dark pairs: contrast does not depend on optional theme tokens. */
  --alyc-ok-text:#166534;--alyc-ok-bg:rgba(22,163,74,.12);--alyc-ok-border:rgba(22,163,74,.38);--alyc-ok-bar:#16a34a;
  --alyc-warn-text:#92400e;--alyc-warn-bg:rgba(217,119,6,.12);--alyc-warn-border:rgba(217,119,6,.38);
  --alyc-err-text:#b91c1c;--alyc-err-border:rgba(220,38,38,.42);
  /* Explicit light/dark neutrals used as fallbacks when a host theme token is missing. */
  --alyc-text:#0f1115;--alyc-text-2:#374151;--alyc-text-3:#4b5563;
  --alyc-surface:#ffffff;--alyc-surface-2:#f9fafb;--alyc-surface-3:#f3f4f6;
  --alyc-border:#7d838c;--alyc-border-strong:#4b5563;--alyc-hover:rgba(38,49,72,.08);
  --alyc-link:#1d4ed8;--alyc-link-hover:#1e40af;--alyc-focus:#2563eb;
  --alyc-neutral-text:#374151;--alyc-neutral-bg:#f3f4f6;--alyc-neutral-border:#858a93;
  /* Scope host alias tokens to the plugin palette so small text and control borders keep AA contrast. */
  --dsw-alias-label-primary:var(--alyc-text);--dsw-alias-label-secondary:var(--alyc-text-2);--dsw-alias-label-tertiary:var(--alyc-text-3);
  --dsw-alias-bg-layer-1:var(--alyc-surface);--dsw-alias-bg-layer-2:var(--alyc-surface-2);--dsw-alias-bg-layer-3:var(--alyc-surface-3);
  --dsw-alias-border-l2:var(--alyc-border);--dsw-alias-border-l3:var(--alyc-border-strong);--dsw-alias-interactive-bg-hover:var(--alyc-hover);
  padding:calc(28px + var(--dsh-frame-top-clearance,0px)) clamp(16px,2vw,24px) 48px;
  color:var(--dsw-alias-label-primary,var(--alyc-text));font-size:14px;line-height:1.5}
body[data-ds-dark-theme] .alyc-page{
  --alyc-ok-text:#86efac;--alyc-ok-bg:rgba(34,197,94,.16);--alyc-ok-border:rgba(74,222,128,.42);--alyc-ok-bar:#4ade80;
  --alyc-warn-text:#fcd34d;--alyc-warn-bg:rgba(245,158,11,.16);--alyc-warn-border:rgba(251,191,36,.40);
  --alyc-err-text:#fca5a5;--alyc-err-border:rgba(248,113,113,.45);
  --alyc-text:#f9fafb;--alyc-text-2:#d1d5db;--alyc-text-3:#b8bdc4;
  --alyc-surface:#232324;--alyc-surface-2:#2c2c2e;--alyc-surface-3:#353638;
  --alyc-border:#7c828d;--alyc-border-strong:#b8bdc4;--alyc-hover:rgba(255,255,255,.1);
  --alyc-link:#93c5fd;--alyc-link-hover:#bfdbfe;--alyc-focus:#60a5fa;
  --alyc-neutral-text:#d1d5db;--alyc-neutral-bg:#2c2c2e;--alyc-neutral-border:#7c828d;
}
.alyc-head{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}
.alyc-headText{display:flex;flex-direction:column;gap:6px;flex:1;min-width:220px}
.alyc-title{margin:0;font-size:20px;font-weight:600;line-height:1.4}
.alyc-desc{margin:0;font-size:13px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-actions{display:flex;align-items:center;gap:8px}
.alyc-btn{appearance:none;font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;
  padding:5px 12px;font-size:13px;line-height:20px;border-radius:var(--dsw-radius-md,8px);
  border:1px solid var(--dsw-alias-border-l2,var(--alyc-border));background:var(--dsw-alias-bg-layer-1,var(--alyc-surface));color:var(--dsw-alias-label-secondary,var(--alyc-text-2))}
.alyc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--alyc-hover));color:var(--dsw-alias-label-primary,var(--alyc-text))}
.alyc-btn:focus-visible{outline:2px solid var(--alyc-focus);outline-offset:2px}
.alyc-btn:disabled{opacity:.55;cursor:default}
.alyc-btn--primary{border-color:#2563eb;background:#2563eb;color:#fff}
.alyc-btn--primary:hover:not(:disabled){border-color:#1d4ed8;background:#1d4ed8;color:#fff}
.alyc-btn--primary:active:not(:disabled){border-color:#1e40af;background:#1e40af;color:#fff}
.alyc-btn--primary:disabled{border-color:#1d4ed8;background:#1d4ed8;color:#fff;opacity:1}
.alyc-meta{margin-top:10px;display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3));font-variant-numeric:tabular-nums}
.alyc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:12px;margin-top:18px}
.alyc-card{border:.5px solid var(--dsw-alias-border-l2,var(--alyc-border));border-radius:var(--dsw-radius-lg,12px);
  background:var(--dsw-alias-bg-layer-1,var(--alyc-surface));padding:14px 16px;display:flex;flex-direction:column;gap:4px;min-width:0}
.alyc-cardLabel{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-cardValue{font-size:22px;font-weight:600;line-height:1.3;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.alyc-cardNote{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3));font-variant-numeric:tabular-nums}
.alyc-sectionTitle{margin:26px 0 10px;font-size:15px;font-weight:600}
.alyc-list{display:flex;flex-direction:column;gap:10px}
.alyc-row{border:.5px solid var(--dsw-alias-border-l2,var(--alyc-border));border-radius:var(--dsw-radius-md,8px);
  background:var(--dsw-alias-bg-layer-2,var(--alyc-surface-2));padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.alyc-rowTop{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.alyc-rowName{font-weight:600;min-width:0;overflow-wrap:anywhere}
.alyc-chip{font-size:11px;line-height:18px;padding:0 8px;border-radius:999px;border:.5px solid transparent;white-space:nowrap}
.alyc-chip--available{color:var(--alyc-ok-text);background:var(--alyc-ok-bg);border-color:var(--alyc-ok-border)}
.alyc-chip--expired{color:var(--dsw-alias-label-secondary,var(--alyc-neutral-text));background:var(--dsw-alias-bg-layer-3,var(--alyc-neutral-bg));border-color:var(--dsw-alias-border-l2,var(--alyc-neutral-border))}
.alyc-chip--used{color:var(--alyc-warn-text);background:var(--alyc-warn-bg);border-color:var(--alyc-warn-border)}
.alyc-chip--other{color:var(--alyc-neutral-text);background:var(--alyc-neutral-bg);border-color:var(--alyc-neutral-border)}
.alyc-amount{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.alyc-amount small{font-weight:400;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-bar{height:5px;border-radius:999px;background:var(--dsw-alias-bg-layer-3,var(--alyc-surface-3));overflow:hidden}
.alyc-barFill{height:100%;border-radius:999px;background:var(--alyc-ok-bar)}
.alyc-rowMeta{display:flex;flex-wrap:wrap;gap:2px 14px;font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-notice{border:.5px solid var(--dsw-alias-border-l2,var(--alyc-border));border-radius:var(--dsw-radius-lg,12px);
  background:var(--dsw-alias-bg-layer-1,var(--alyc-surface));padding:18px 20px;margin-top:18px;display:flex;flex-direction:column;gap:10px}
.alyc-notice--error{border-color:var(--alyc-err-border)}
.alyc-notice--ok{border-color:var(--alyc-ok-border)}
.alyc-notice--env{margin-top:12px;padding:10px 14px}
.alyc-notice--warn{border-color:var(--alyc-warn-border);background:var(--alyc-warn-bg)}
.alyc-notice--warn p{color:var(--alyc-warn-text)}
.alyc-noticeTitle{margin:0;font-size:15px;font-weight:600}
.alyc-notice p{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary,var(--alyc-text-2))}
.alyc-okTitle{margin:0;font-size:14px;font-weight:600;color:var(--alyc-ok-text)}
.alyc-eyebrow{font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-steps{margin:0;padding-left:18px;font-size:13px;color:var(--dsw-alias-label-secondary,var(--alyc-text-2));display:flex;flex-direction:column;gap:6px}
.alyc-links{display:flex;flex-wrap:wrap;gap:6px 16px}
.alyc-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:4px}
.alyc-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.alyc-field label{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-input{font:inherit;font-size:13px;line-height:20px;padding:6px 10px;border-radius:var(--dsw-radius-md,8px);
  border:1px solid var(--dsw-alias-border-l2,var(--alyc-border));background:var(--dsw-alias-bg-layer-1,var(--alyc-surface));color:var(--dsw-alias-label-primary,var(--alyc-text));min-width:0}
.alyc-input:focus{outline:none;border-color:var(--dsw-alias-border-l3,var(--alyc-border-strong))}
.alyc-input:focus-visible{outline:2px solid var(--alyc-focus);outline-offset:1px}
.alyc-input[aria-invalid="true"]{border-color:var(--alyc-err-text)}
.alyc-fieldErr{font-size:12px;color:var(--alyc-err-text);overflow-wrap:anywhere}
.alyc-formFoot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:2px}
.alyc-hint{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-subtle{margin:0;font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-error{color:var(--alyc-err-text);font-size:13px;overflow-wrap:anywhere}
.alyc-link{color:var(--dsw-alias-label-secondary,var(--alyc-link));font-size:12px;text-decoration:none;border-bottom:1px dashed var(--dsw-alias-border-l3,var(--alyc-border-strong))}
.alyc-link:hover{color:var(--dsw-alias-label-primary,var(--alyc-link-hover))}
.alyc-link:focus-visible{outline:2px solid var(--alyc-focus);outline-offset:2px;border-radius:2px}
.alyc-foot{margin-top:26px;font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-codeBlock{margin:0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-3,var(--alyc-surface-3));
  font:12px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-secondary,var(--alyc-text-2));
  overflow:auto;white-space:pre-wrap;word-break:break-word;max-width:100%}
.alyc-policy{display:flex;flex-direction:column;gap:8px;padding:12px;border:.5px solid var(--dsw-alias-border-l2,var(--alyc-border));
  border-radius:8px;background:var(--dsw-alias-bg-layer-2,var(--alyc-surface-2))}
.alyc-policyRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.alyc-policyName{font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-secondary,var(--alyc-text-2));overflow-wrap:anywhere}
.alyc-rawError{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3));overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.alyc-diag{margin-top:2px}
.alyc-diag summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-tertiary,var(--alyc-text-3))}
.alyc-diag summary:focus-visible{outline:2px solid var(--alyc-focus);outline-offset:2px;border-radius:2px}
.alyc-wizardSteps{display:flex;flex-direction:column;gap:14px;margin:0;padding:0;list-style:none}
.alyc-wizardStep{display:flex;flex-direction:column;gap:5px}
.alyc-wizardStepTitle{margin:0;font-size:13px;font-weight:600}
.alyc-wizardStep p{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary,var(--alyc-text-2))}
@media (prefers-reduced-motion: no-preference) { .alyc-barFill{transition:width .25s ease} }
`

    function formatMoney(value, currency) {
      const number = Number(value) || 0
      const text = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number)
      return (currency === 'CNY' || !currency ? '¥' : `${currency} `) + text
    }

    function formatDay(value) {
      if (!value) return ''
      const time = Date.parse(value)
      if (!Number.isFinite(time)) return String(value)
      const date = new Date(time)
      const pad = number => String(number).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    }

    function formatTime(value) {
      if (!value) return ''
      const time = Date.parse(value)
      if (!Number.isFinite(time)) return ''
      const date = new Date(time)
      const pad = number => String(number).padStart(2, '0')
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function statusText(status, t) {
      if (status === 'available') return t('statusAvailable')
      if (status === 'expired') return t('statusExpired')
      if (status === 'used') return t('statusUsed')
      return t('statusOther')
    }

    function CouponIcon() {
      return h('svg', {
        viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
      h('path', {
        d: 'M1.75 5.25A1.5 1.5 0 0 1 3.25 3.75h9.5a1.5 1.5 0 0 1 1.5 1.5v1a1.25 1.25 0 0 0 0 2.5v1.5a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-1.5a1.25 1.25 0 0 0 0-2.5v-1Z',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M8 5.6v4.8M9.3 7H7.4a.85.85 0 0 0 0 1.7h1.2a.85.85 0 0 1 0 1.7H6.7',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round',
      }))
    }

    /** 与宿主 lib/validate.js 保持同一套规则：先在前端拦住明显错误，减少一次无效请求。 */
    function localValidate(form) {
      const fields = {}
      const id = form.accessKeyId.trim()
      const secret = form.accessKeySecret.trim()
      if (!id) fields.accessKeyId = 'missingId'
      else if (/^sk-/i.test(id)) fields.accessKeyId = 'looksLikeBailianKey'
      else if (/^STS\./i.test(id)) fields.accessKeyId = 'stsKey'
      else if (!id.startsWith('LTAI')) fields.accessKeyId = 'badIdPrefix'
      else if (!/^LTAI[0-9A-Za-z]{12,30}$/.test(id)) fields.accessKeyId = 'badIdFormat'
      if (!secret) fields.accessKeySecret = 'missingSecret'
      else if (/^sk-/i.test(secret)) fields.accessKeySecret = 'looksLikeBailianKey'
      else if (!/^[0-9A-Za-z]{16,64}$/.test(secret)) fields.accessKeySecret = 'badSecretFormat'
      return fields
    }

    const VALIDATION_KEYS = {
      missingId: 'vMissingId',
      missingSecret: 'vMissingSecret',
      looksLikeBailianKey: 'vLooksLikeBailian',
      stsKey: 'vStsKey',
      badIdPrefix: 'vBadIdPrefix',
      badIdFormat: 'vBadIdFormat',
      badSecretFormat: 'vBadSecretFormat',
    }

    function validationMessage(code, t) {
      return t(VALIDATION_KEYS[code] || 'vGeneric')
    }

    function fieldsByCode(fields) {
      const out = {}
      for (const item of fields || []) {
        if (item && item.field && item.code && !(item.field in out)) out[item.field] = item.code
      }
      return out
    }

    async function postJson(path, body) {
      const response = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => null)
      return { status: response.status, body: data }
    }

    async function copyText(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // 剪贴板 API 不可用时走下面的兜底。
      }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '-1000px'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        return ok
      } catch {
        return false
      }
    }

    function useCopy() {
      const [copyState, setCopyState] = useState(null)
      const timerRef = useRef(null)
      const onCopy = useCallback(async (key, text) => {
        const ok = await copyText(String(text || ''))
        setCopyState({ key, ok })
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => setCopyState(null), 2000)
      }, [])
      useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current) }, [])
      return { copyState, onCopy }
    }

    function copyLabel(t, copyState, key, idle) {
      return copyState && copyState.key === key ? (copyState.ok ? t('copied') : t('copyFailed')) : idle
    }

    function policyButtons({ t, copyState, onCopy, name, json }) {
      return h(React.Fragment, null,
        h('button', { type: 'button', className: 'alyc-btn', onClick: () => onCopy('policyName', name) }, copyLabel(t, copyState, 'policyName', t('copyPolicyName'))),
        h('button', { type: 'button', className: 'alyc-btn', onClick: () => onCopy('policy', json) }, copyLabel(t, copyState, 'policy', t('copyPolicy'))),
      )
    }

    function PolicyBox(props) {
      const { t, copyPolicy, copyState, onCopy } = props
      if (!copyPolicy) return null
      return h('div', { className: 'alyc-policy' },
        h('div', { className: 'alyc-policyName' }, `策略名 / Policy: ${POLICY_NAME}`),
        h('pre', { className: 'alyc-codeBlock' }, copyPolicy),
        h('div', { className: 'alyc-policyRow' }, policyButtons({ t, copyState, onCopy, name: POLICY_NAME, json: copyPolicy })),
      )
    }

    /** 错误引导卡：服务端返回 { kind, zh:{title,what,steps,links,copyPolicy?}, en:{...} }。 */
    function GuideCard(props) {
      const { t, lang, guide, error, diagnostics, eyebrow, actions, onCopy, copyState } = props
      const loc = guide && typeof guide === 'object' ? (guide[lang] || guide.zh || null) : null
      const title = loc && loc.title ? loc.title : (error && error.message ? error.message : t('errorTitle'))
      const hasGuide = Boolean(loc)
      // 没有结构化引导（例如宿主 500 或本机服务异常）时也给兜底说明和下一步，不能只甩一串错误码。
      const what = loc && loc.what ? loc.what : (hasGuide ? '' : t('fallbackWhat'))
      const steps = loc && Array.isArray(loc.steps) && loc.steps.length > 0 ? loc.steps : (hasGuide ? [] : [t('fallbackStep1'), t('fallbackStep2')])
      const links = loc && Array.isArray(loc.links) && loc.links.length > 0 ? loc.links
        : (hasGuide ? [] : [{ url: CONSOLE_COUPONS, label: { zh: t('openCoupons'), en: t('openCoupons') } }])
      const copyPolicy = loc && loc.copyPolicy ? loc.copyPolicy : ''
      const copied = copyState && copyState.key === 'diag'
      const copyLabel = copied ? (copyState.ok ? t('copied') : t('copyFailed')) : t('copyDiag')
      return h('div', { className: 'alyc-notice alyc-notice--error' },
        eyebrow ? h('div', { className: 'alyc-eyebrow' }, eyebrow) : null,
        h('h2', { className: 'alyc-noticeTitle' }, title),
        what ? h('p', {}, what) : null,
        steps.length > 0 ? h('ol', { className: 'alyc-steps' }, steps.map((step, index) => h('li', { key: index }, step))) : null,
        copyPolicy ? h(PolicyBox, { t, copyPolicy, copyState, onCopy }) : null,
        links.length > 0 ? h('div', { className: 'alyc-links' }, links.map((link, index) => h('a', {
          key: index, className: 'alyc-link', href: link.url, target: '_blank', rel: 'noreferrer',
        }, link.label && (link.label[lang] || link.label.zh) ? (link.label[lang] || link.label.zh) : link.url))) : null,
        h('div', { className: 'alyc-formFoot' },
          actions || null,
          diagnostics ? h('button', { type: 'button', className: 'alyc-btn', onClick: () => onCopy && onCopy('diag', diagnostics) }, copyLabel) : null,
        ),
        error ? h('div', { className: 'alyc-rawError' },
          `${t('rawError')} ${error.code || 'Error'}${error.httpStatus ? ` · HTTP ${error.httpStatus}` : ''}${error.requestId ? ` · RequestId ${error.requestId}` : ''}`,
          error.message ? h('div', {}, error.message) : null,
        ) : null,
        diagnostics ? h('details', { className: 'alyc-diag' },
          h('summary', {}, t('diagnosticsTitle')),
          h('pre', { className: 'alyc-codeBlock', style: { marginTop: '8px' } }, diagnostics),
        ) : null,
      )
    }

    /**
     * 凭据表单。流程：
     *   - 「测试连接」：POST /credentials/test，只验证不保存；
     *   - 「测试并保存」：POST /credentials；宿主先验证，成功或仅权限类失败都会保存，
     *     Key 不存在 / Secret 不匹配不保存（saved:false），表单留着让用户改。
     */
    function CredentialForm(props) {
      const { t, lang, configured, onSaved, onCancel, onRemove } = props
      const [form, setForm] = useState({ accessKeyId: '', accessKeySecret: '' })
      const [touched, setTouched] = useState({})
      const [submitted, setSubmitted] = useState(false)
      const [serverFields, setServerFields] = useState({})
      const [busy, setBusy] = useState('')
      const [result, setResult] = useState(null)
      const [resultKind, setResultKind] = useState('')
      const [errorText, setErrorText] = useState('')
      const [confirmRemove, setConfirmRemove] = useState(false)
      const { copyState, onCopy } = useCopy()

      const localErrors = useMemo(() => localValidate(form), [form])
      const shownErrors = {}
      for (const field of ['accessKeyId', 'accessKeySecret']) {
        const value = form[field].trim()
        const code = localErrors[field]
        // 百炼 sk- Key、STS 临时凭证、以及明显不是 LTAI 开头的内容，输入过程中就立刻在表单内拦截说明。
        const immediate = code === 'looksLikeBailianKey' || code === 'stsKey'
          || (field === 'accessKeyId' && code === 'badIdPrefix' && value !== '' && !'LTAI'.startsWith(value))
        if (serverFields[field]) shownErrors[field] = serverFields[field]
        else if (code && (touched[field] || submitted || immediate)) shownErrors[field] = code
      }

      const onChange = field => event => {
        const value = event.target.value
        setForm(current => ({ ...current, [field]: value }))
        setServerFields(current => {
          if (!current[field]) return current
          const next = { ...current }
          delete next[field]
          return next
        })
        setResult(null)
        setResultKind('')
        setErrorText('')
        setConfirmRemove(false)
      }
      const onBlur = field => () => setTouched(current => current[field] ? current : ({ ...current, [field]: true }))

      const submitCredentials = useCallback(async kind => {
        setSubmitted(true)
        setErrorText('')
        setResult(null)
        setResultKind('')
        if (Object.keys(localValidate(form)).length > 0) return
        setBusy(kind)
        try {
          const payload = { accessKeyId: form.accessKeyId.trim(), accessKeySecret: form.accessKeySecret.trim() }
          const { status, body } = await postJson(kind === 'test' ? '/credentials/test' : '/credentials', payload)
          if (status === 400 && body && body.validation) {
            setServerFields(fieldsByCode(body.validation.fields))
            setErrorText(body.error && body.error.message ? body.error.message : '')
            return
          }
          if (!body || typeof body !== 'object') {
            setErrorText(`HTTP ${status}`)
            return
          }
          if (kind === 'save' && body.saved === true) {
            setForm({ accessKeyId: '', accessKeySecret: '' })
            await onSaved()
            return
          }
          if (!body.guide && !body.ok) {
            // 宿主内部错误 / 凭据写入失败：只有错误消息可展示。
            setErrorText((body.error && (body.error.message || body.error.code)) || `HTTP ${status}`)
            return
          }
          setResult(body)
          setResultKind(kind)
        } catch (error) {
          setErrorText(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }, [form, onSaved])

      const onRemoveClick = useCallback(async () => {
        if (!confirmRemove) { setConfirmRemove(true); return }
        setBusy('remove')
        setErrorText('')
        try {
          await onRemove()
        } catch (error) {
          setErrorText(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
          setConfirmRemove(false)
        }
      }, [confirmRemove, onRemove])

      const fieldNode = (field, opts) => h('div', { className: 'alyc-field' },
        h('label', { htmlFor: opts.id }, opts.label),
        h('input', {
          id: opts.id, className: 'alyc-input', type: opts.type, autoComplete: 'off', spellCheck: false,
          placeholder: opts.placeholder, value: form[field], onChange: onChange(field), onBlur: onBlur(field),
          'aria-invalid': shownErrors[field] ? 'true' : undefined,
          'aria-describedby': shownErrors[field] ? `${opts.id}-err` : `${opts.id}-hint`,
        }),
        shownErrors[field]
          ? h('div', { className: 'alyc-fieldErr', id: `${opts.id}-err`, role: 'alert' }, validationMessage(shownErrors[field], t))
          : h('div', { className: 'alyc-hint', id: `${opts.id}-hint` }, opts.hint),
      )

      const fields = h('div', { className: 'alyc-form' },
        fieldNode('accessKeyId', { id: 'alyc-ak-id', type: 'text', label: t('akId'), placeholder: t('akPlaceholderId'), hint: t('akIdHint') }),
        fieldNode('accessKeySecret', { id: 'alyc-ak-secret', type: 'password', label: t('akSecret'), placeholder: t('akPlaceholderSecret'), hint: t('akPlaceholderSecret') }),
      )

      let resultNode = null
      const emptyWarning = result && result.ok && result.status === 'empty' && result.emptyCheck && result.emptyCheck.verified !== true
      if (emptyWarning) {
        const verifiedFalse = result.emptyCheck.verified === false
        resultNode = h(React.Fragment, null,
          h('div', { className: 'alyc-notice alyc-notice--warn', role: 'status' },
            h('p', { style: { fontWeight: 600 } }, t('testPassWarning')),
            h('p', {}, verifiedFalse ? t('testPassPermissionWarning') : t('testPassUnknownWarning')),
          ),
          verifiedFalse ? h(GuideCard, {
            t, lang, guide: result.guide || result.emptyCheck.guide, error: result.error || { code: result.emptyCheck.code || 'UnknownError', message: '' },
            diagnostics: result.diagnostics || '', eyebrow: t('guideEyebrowTestWarning'),
            onCopy, copyState,
          }) : null,
        )
      } else if (result && result.ok) {
        resultNode = h('div', { className: 'alyc-notice alyc-notice--ok', role: 'status' },
          h('div', { className: 'alyc-okTitle' }, t('testPass')),
          h('p', {}, result.source === 'QueryCashCoupons' && result.fallback ? t('testPassFallback') : t('testPassPrimary')),
        )
      } else if (result && !result.ok) {
        resultNode = h(GuideCard, {
          t, lang, guide: result.guide, error: result.error, diagnostics: result.diagnostics || '',
          eyebrow: resultKind === 'test' || result.saved === false
            ? (result.keptExisting ? (result.retryable ? t('guideEyebrowRetryKept') : t('guideEyebrowKept')) : t('guideEyebrowFailed'))
            : t('guideEyebrowSavedFailed'),
          onCopy, copyState,
        })
      }

      const foot = h('div', { className: 'alyc-formFoot' },
        h('button', {
          type: 'button', className: 'alyc-btn alyc-btn--primary', disabled: busy !== '',
          onClick: () => submitCredentials('save'),
        }, busy === 'save' ? t('saving') : t('save')),
        h('button', {
          type: 'button', className: 'alyc-btn', disabled: busy !== '',
          onClick: () => submitCredentials('test'),
        }, busy === 'test' ? t('testing') : t('test')),
        onCancel ? h('button', { type: 'button', className: 'alyc-btn', disabled: busy !== '', onClick: onCancel }, t('cancel')) : null,
        configured && onRemove ? h('button', {
          type: 'button', className: 'alyc-btn', disabled: busy !== '', onClick: onRemoveClick,
        }, busy === 'remove' ? t('removing') : confirmRemove ? t('removeConfirm') : t('remove')) : null,
      )

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        fields,
        foot,
        errorText ? h('div', { className: 'alyc-error', role: 'alert' },
          errorText,
          h('div', { className: 'alyc-hint', style: { marginTop: '4px' } }, t('credentialErrorHint')),
        ) : null,
        resultNode,
        h('div', { className: 'alyc-hint' }, t('footnote')),
      )
    }

    function CouponPage(props) {
      const t = props.t
      const lang = t('title') === zh.title ? 'zh' : 'en'
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState('')
      const [showSettings, setShowSettings] = useState(false)
      const { copyState, onCopy } = useCopy()

      const load = useCallback(async force => {
        setLoading(true)
        setLoadError('')
        try {
          const response = await fetch(`${API}/overview${force ? '?refresh=1' : ''}`, {
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          })
          const body = await response.json().catch(() => null)
          if (body && typeof body === 'object') setData(body)
          else setLoadError(`${t('loadFailed')}：HTTP ${response.status}`)
        } catch (error) {
          setLoadError(`${t('loadFailed')}：${error && error.message ? error.message : error}`)
        } finally {
          setLoading(false)
        }
      }, [t])

      useEffect(() => { void load(false) }, [load])

      const onRefresh = useCallback(() => { void load(true) }, [load])

      const handleSaved = useCallback(async () => {
        setShowSettings(false)
        setData(null)
        await load(true)
      }, [load])

      const handleRemove = useCallback(async () => {
        const response = await fetch(`${API}/credentials`, { method: 'DELETE', headers: { Accept: 'application/json' } })
        if (!response.ok) {
          const body = await response.json().catch(() => null)
          throw new Error((body && body.error && body.error.message) || `HTTP ${response.status}`)
        }
        setShowSettings(false)
        setData(null)
        await load(true)
      }, [load])

      const summary = data && data.summary ? data.summary : null
      const coupons = data && Array.isArray(data.coupons) ? data.coupons : []
      const configured = Boolean(data && data.configured)
      const failed = Boolean(data && data.ok === false)
      const outcome = data ? (data.outcome || (failed ? 'error' : configured ? 'coupons' : 'unconfigured')) : 'loading'
      const needSetup = !loading && Boolean(data) && !configured
      const editing = configured && showSettings

      const retryButton = h('button', { type: 'button', key: 'retry', className: 'alyc-btn alyc-btn--primary', disabled: loading, onClick: onRefresh }, loading ? t('refreshing') : t('retry'))
      const settingsButton = h('button', { type: 'button', key: 'settings', className: 'alyc-btn', onClick: () => setShowSettings(true) }, t('settings'))

      // 首次配置 / 更换凭证共用的向导。
      const wizard = needSetup || editing ? h('div', { className: 'alyc-notice' },
        h('h2', { className: 'alyc-noticeTitle' }, editing ? t('settings') : t('setupTitle')),
        editing
          ? h('p', {}, t('editNote'))
          : h(React.Fragment, null,
            h('p', {}, t('wizardIntro')),
            h('ol', { className: 'alyc-wizardSteps' },
              h('li', { className: 'alyc-wizardStep' },
                h('h3', { className: 'alyc-wizardStepTitle' }, t('w1Title')),
                h('p', {}, t('w1Text')),
                h('div', { className: 'alyc-links' }, h('a', { className: 'alyc-link', href: CONSOLE_RAM_USERS, target: '_blank', rel: 'noreferrer' }, t('w1Link'))),
              ),
              h('li', { className: 'alyc-wizardStep' },
                h('h3', { className: 'alyc-wizardStepTitle' }, t('w2Title')),
                h('p', {}, t('w2Text')),
                h('div', { className: 'alyc-policy' },
                  h('div', { className: 'alyc-policyName' }, `${t('w2PolicyNameLabel')}: ${SYSTEM_POLICY_NAME}`),
                  h('div', { className: 'alyc-policyRow' },
                    h('button', {
                      type: 'button', className: 'alyc-btn',
                      onClick: () => onCopy('systemPolicyName', SYSTEM_POLICY_NAME),
                    }, copyLabel(t, copyState, 'systemPolicyName', t('copySystemPolicyName'))),
                  ),
                ),
                h('p', { className: 'alyc-subtle' }, t('w2PolicyNameHint')),
                h('div', { className: 'alyc-links' },
                  h('a', { className: 'alyc-link', href: CONSOLE_RAM_USERS, target: '_blank', rel: 'noreferrer' }, t('w2Link')),
                  h('a', { className: 'alyc-link', href: CONSOLE_RAM_POLICIES, target: '_blank', rel: 'noreferrer' }, t('w2PolicyLink')),
                ),
                h('p', { className: 'alyc-subtle' }, t('w2PolicyTitle')),
                h('p', { className: 'alyc-subtle' }, t('w2PolicyText')),
                h(PolicyBox, { t, copyPolicy: POLICY_JSON, copyState, onCopy }),
              ),
              h('li', { className: 'alyc-wizardStep' },
                h('h3', { className: 'alyc-wizardStepTitle' }, t('w3Title')),
                h('p', { className: 'alyc-subtle' }, t('wizardTip')),
              ),
            ),
          ),
        h(CredentialForm, {
          t, lang, configured,
          onSaved: handleSaved,
          onCancel: editing ? () => setShowSettings(false) : null,
          onRemove: configured ? handleRemove : null,
        }),
      ) : null

      const errorCard = failed && !editing ? h(GuideCard, {
        t, lang, guide: data.guide, error: data.error, diagnostics: data.diagnostics || '',
        eyebrow: outcome === 'no_permission' ? t('permEyebrow') : null,
        actions: h(React.Fragment, null, retryButton, settingsButton),
        onCopy, copyState,
      }) : null

      // 空结果的三种可能：确实没有 / 可能没权限 / 无法确认。
      let emptyNode = null
      if (data && outcome === 'empty' && !editing) {
        const check = data.emptyCheck || {}
        const couponLink = h('div', { className: 'alyc-links' },
          h('a', { className: 'alyc-link', href: CONSOLE_COUPONS, target: '_blank', rel: 'noreferrer' }, t('openCoupons')),
        )
        if (check.verified === false) {
          emptyNode = h(React.Fragment, null,
            h('div', { className: 'alyc-notice' },
              h('h2', { className: 'alyc-noticeTitle' }, t('emptyUnverifiedTitle')),
              h('p', {}, t('emptyUnverifiedText')),
              couponLink,
            ),
            h(GuideCard, {
              t, lang, guide: check.guide, error: check.code ? { code: check.code, message: '' } : null, diagnostics: data.diagnostics || '',
              actions: h(React.Fragment, null, retryButton, settingsButton),
              onCopy, copyState,
            }),
          )
        } else if (check.verified === true) {
          emptyNode = h('div', { className: 'alyc-notice' },
            h('h2', { className: 'alyc-noticeTitle' }, t('emptyVerifiedTitle')),
            h('p', {}, t('emptyVerifiedText')),
            h('div', { className: 'alyc-formFoot' },
              retryButton,
              data.diagnostics ? h('button', {
                type: 'button', className: 'alyc-btn',
                onClick: () => onCopy('diag', data.diagnostics),
              }, copyLabel(t, copyState, 'diag', t('copyDiag'))) : null,
            ),
            couponLink,
          )
        } else {
          emptyNode = h('div', { className: 'alyc-notice' },
            h('h2', { className: 'alyc-noticeTitle' }, t('emptyUnknownTitle')),
            h('p', {}, t('emptyUnknownText')),
            h('div', { className: 'alyc-formFoot' },
              retryButton, settingsButton,
              data.diagnostics ? h('button', {
                type: 'button', className: 'alyc-btn',
                onClick: () => onCopy('diag', data.diagnostics),
              }, copyState && copyState.key === 'diag' ? (copyState.ok ? t('copied') : t('copyFailed')) : t('copyDiag')) : null,
            ),
            couponLink,
          )
        }
      }

      const summaryCards = summary && outcome === 'coupons' ? h('div', { className: 'alyc-grid' },
        h('div', { className: 'alyc-card' },
          h('div', { className: 'alyc-cardLabel' }, t('summaryRemaining')),
          h('div', { className: 'alyc-cardValue' }, formatMoney(summary.remaining, summary.currency)),
          h('div', { className: 'alyc-cardNote' }, `${t('summaryAvailable')} ${summary.availableCount} / ${summary.totalCount}`),
        ),
        h('div', { className: 'alyc-card' },
          h('div', { className: 'alyc-cardLabel' }, t('summaryFace')),
          h('div', { className: 'alyc-cardValue' }, formatMoney(summary.faceValue, summary.currency)),
          h('div', { className: 'alyc-cardNote' }, `${t('summaryUsed')} ${formatMoney(summary.used, summary.currency)}`),
        ),
        h('div', { className: 'alyc-card' },
          h('div', { className: 'alyc-cardLabel' }, t('nextExpiry')),
          h('div', { className: 'alyc-cardValue', style: { fontSize: '18px' } }, summary.nextExpiry ? formatDay(summary.nextExpiry.at) : t('noExpiry')),
          h('div', { className: 'alyc-cardNote' }, summary.nextExpiry ? summary.nextExpiry.no : ''),
        ),
      ) : null

      const couponRows = outcome === 'coupons' ? coupons.map((coupon, index) => {
        const ratio = coupon.amount > 0 ? Math.max(0, Math.min(1, coupon.remaining / coupon.amount)) : 0
        const meta = []
        if (coupon.no) meta.push(`No. ${coupon.no}`)
        if (coupon.end) meta.push(`${t('expires')} ${formatDay(coupon.end)}`)
        else meta.push(t('permanent'))
        if (coupon.start) meta.push(`${formatDay(coupon.start)} 起`)
        if (coupon.scope) meta.push(coupon.scope)
        if (coupon.limit) meta.push(coupon.limit)
        return h('div', { className: 'alyc-row', key: `${coupon.no || 'coupon'}-${index}` },
          h('div', { className: 'alyc-rowTop' },
            h('span', { className: 'alyc-rowName' }, coupon.type || '代金券'),
            h('span', { className: `alyc-chip alyc-chip--${coupon.status || 'other'}` }, statusText(coupon.status, t)),
            h('span', { className: 'alyc-amount' },
              formatMoney(coupon.remaining, coupon.currency),
              coupon.amount !== coupon.remaining ? h('small', {}, ` / ${formatMoney(coupon.amount, coupon.currency)}`) : null),
          ),
          h('div', { className: 'alyc-bar' }, h('div', { className: 'alyc-barFill', style: { width: `${Math.round(ratio * 100)}%` } })),
          h('div', { className: 'alyc-rowMeta' }, meta.filter(Boolean).map((text, metaIndex) => h('span', { key: metaIndex }, text))),
        )
      }) : null

      const list = outcome === 'coupons' ? h('div', { className: 'alyc-list' }, couponRows) : null

      const metaLine = data && configured ? h('div', { className: 'alyc-meta' },
        data.maskedAccessKeyId ? h('span', {}, `${t('credential')} ${data.maskedAccessKeyId}`) : null,
        data.fetchedAt ? h('span', {}, `${t('updatedAt')} ${formatTime(data.fetchedAt)}`) : null,
        data.source ? h('span', {}, `${t('source')} ${data.source}${data.cached ? t('cached') : ''}`) : null,
        h('a', { className: 'alyc-link', href: CONSOLE_COUPONS, target: '_blank', rel: 'noreferrer' }, t('consoleLink')),
      ) : null
      const envNotice = data && configured && data.credentialSource === 'env'
        ? h('div', { className: 'alyc-notice alyc-notice--env', role: 'status' }, h('p', {}, t('envSourceNotice')))
        : null
      const pagination = data && data.pagination ? data.pagination : null
      const paginationNotice = outcome === 'coupons' && pagination && pagination.complete === false
        ? h('div', { className: 'alyc-notice alyc-notice--warn', role: 'status' },
          h('p', {}, `${t('paginationIncomplete')} (${pagination.loadedCount}${pagination.totalCount != null ? ` / ${pagination.totalCount}` : ''})`))
        : null

      return h(React.Fragment, null,
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { className: 'alyc-page' },
          h('div', { className: 'alyc-head' },
            h('div', { className: 'alyc-headText' },
              h('h1', { className: 'alyc-title' }, t('title')),
              h('div', { className: 'alyc-desc' }, t('subtitle')),
            ),
            h('div', { className: 'alyc-actions' },
              configured && !showSettings ? h('button', {
                type: 'button', className: 'alyc-btn', disabled: loading, onClick: onRefresh,
              }, loading ? t('refreshing') : t('refresh')) : null,
              configured && !showSettings ? settingsButton : null,
              configured && showSettings ? h('button', {
                type: 'button', className: 'alyc-btn', onClick: () => setShowSettings(false),
              }, t('hideSettings')) : null,
            ),
          ),
          metaLine,
          envNotice,
          paginationNotice,
          loading && !data ? h('div', { className: 'alyc-notice' }, h('p', {}, t('loadingText'))) : null,
          loadError ? h('div', { className: 'alyc-notice alyc-notice--error', role: 'alert' },
            h('div', { className: 'alyc-error' }, loadError),
            h('p', {}, t('loadFailedHint')),
            h('div', { className: 'alyc-formFoot' },
              h('button', { type: 'button', className: 'alyc-btn alyc-btn--primary', disabled: loading, onClick: onRefresh },
                loading ? t('refreshing') : t('retry')),
            ),
          ) : null,
          wizard,
          errorCard,
          emptyNode,
          summaryCards,
          outcome === 'coupons' && !editing ? h('h2', { className: 'alyc-sectionTitle' }, t('couponsTitle')) : null,
          outcome === 'coupons' && !editing ? list : null,
          h('div', { className: 'alyc-foot' }, t('footnote')),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-aliyun-coupon: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 40,
          label: () => t('panel'),
          locale: NS,
        }, CouponIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, function AliyunCouponPanel() {
          return h(CouponPage, { t })
        }))
      },
    }
  },
})
