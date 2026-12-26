// dsh-multi-key — browser half.
//
// Packaging contract (see the bundled `dsh-doc` skill's `ui-plugin.md`): the
// built `./client` file is one script that registers the package name and a
// lazy `factory(require)` with the client module loader. Running the bundle
// only registers the factory; the module body runs when the entry materializes.
//
// Two rules from the same skill shape everything below:
//
//   * Never `require` a Harness Client package. `dsh.client.inject` entries only
//     order activation; they are not module dependencies. Primitives change
//     without notice and a throwing component blanks the slot, so the controls
//     here are written out and styled with `--dsw-alias-*` tokens only.
//   * Every resource lives inside `apply` and is disposed by `ctx.effect`.
//
// Data comes from the host over the plugin's own loopback-fenced routes, because
// a bundled (static) client half has no `host.call` — that verb exists only for
// dynamic Cordis packages whose host half registers `harness.handle` handlers.
window.__ModuleLoader__.load({
  id: 'dsh-multi-key',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;

    const NS = 'dsh-multi-key';
    const BASE = '/dsh-multi-key';

    // ---------------------------------------------------------------- strings
    const en = {
      title: 'Multi-key pools',
      chipLabel: 'Multi-key',
      running: 'Running',
      idle: 'Not running',
      usable: 'usable',
      exhausted: 'exhausted',
      unreachable: 'unreachable',
      inUse: 'In use',
      empty: 'No key pool is configured yet.',
      emptyHint: 'Open Settings → Multi-key pools, choose a provider and enter each key separately.',
      refresh: 'Refresh',
      close: 'Close',
      pollAll: 'Test every key',
      polling: 'Testing…',
      revealing: 'Loading…',
      hide: 'Hide',
      report: 'Last test run',
      reportNone: 'No test run yet.',
      reportOf: 'tested',
      duration: 'took',
      median: 'median',
      aborted: 'stopped early',
      fallback: 'Fallback model',
      fallbackOn: 'on',
      fallbackOff: 'off',
      backend: 'Key storage',
      storageHost: 'Host credential store',
      storageSealed: 'Local encrypted store',
      outcomeOk: 'Passed',
      outcomeQuota: 'Quota exhausted',
      outcomeAuth: 'Authentication failed',
      outcomeUnreachable: 'Connection failed',
      outcomeError: 'Inconclusive (model/upstream error)',
      pool: 'Pool',
      keys: 'keys',
      provider: 'Provider',
      priority: 'Priority',
      cooldown: 'Cooling for',
      disabled: 'disabled',
      addPool: 'Add a key pool',
      poolName: 'Pool name',
      pasteKeys: 'Keys',
      pasteKeysHint: 'One key per line.\nname = sk-…\nsk-…\n\nNames are optional; a key is never shown again in full unless you ask for it.',
      save: 'Save',
      saving: 'Saving…',
      needPoolName: 'Give the pool a name.',
      needProvider: 'Choose a provider.',
      needKeys: 'Paste at least one key.',
      noProviders: 'No provider is registered yet — configure one under Settings → Models first.',
      openSettings: 'Open settings',
      // per-key card
      pause: 'Pause',
      resume: 'Resume',
      pausedBadge: 'paused',
      manual: 'manual',
      expandHint: 'Open this key for editing',
      keyName: 'Name',
      keyNameHint: 'primary account',
      keyValue: 'API key',
      keyValueKeep: 'leave blank to keep the stored value',
      keyValueMissing: 'no value stored yet — paste one',
      noValue: 'no value stored',
      test: 'Test',
      testing: 'Testing…',
      reveal: 'Show',
      removeKey: 'Remove',
      noModels: 'this provider advertises no model',
      // policy
      policy: 'Global rotation policy (defaults)',
      policyScope: 'Applies wherever a pool has no value of its own.',
      cooldownMs: 'Connection failure cooldown (minutes)',
      cooldownMsHint: 'Temporary limits and credential faults; timeouts/5xx never mark a key bad.',
      cooldownMaxMs: 'Cooldown ceiling',
      quotaCooldownMs: 'Quota exhaustion cooldown (minutes)',
      quotaCooldownMsHint: 'How long a spent key is set aside before it is tried again.',
      switchEveryCalls: 'Switch key every N calls',
      switchEveryCallsHint: '0 = off; N = hand over after N successes.',
      maxSwitchesPerStep: 'Max keys per request',
      maxSwitchesHint: '0 = every key in the pool.',
      requeueAfterCooldown: 'Re-try a key once its cooldown elapses',
      requeueHint: 'For quotas that reset, or per-minute rate limits.',
      modelBound: 'Isolate key failures by model',
      modelBoundHint: 'Each model keeps its own failures and cooldowns, so another model tries every key. Manual marks still apply everywhere.',
      modelBoundShort: 'Per-model health',
      // fallback
      fallbackEnable: 'Use a fallback model when every key has failed',
      fallbackHint: 'Pick a route on a different provider if you want the last resort to be truly independent.',
      fallbackClear: 'Turn off',
      model: 'Model',
      markUnreachable: 'Mark unreachable',
      markExhausted: 'Mark exhausted',
      clearState: 'Clear status',
      revealWarning: 'Showing a full key hands its plaintext to anything on this machine that can reach the local port.',
      unavailable: 'The host bridge is unavailable.',
      failed: 'Request failed',
      since: 'last used',
      never: 'never',
      subtitle: 'Automatic failover, with every key under your control.',
      loading: 'Connecting to the host…',
      bridgeMissing: 'The host routes are not loaded. Restart DeepSeek Harness, then refresh this page.',
      conflict: 'Settings changed in another window. The latest version has been loaded; review and save again.',
      poolExists: 'This pool or provider already exists. Add keys to the existing pool instead.',
      addKeys: 'Add keys',
      removePool: 'Delete pool',
      confirmRemove: 'Remove this key from rotation and delete its stored value?',
      confirmPool: 'Delete this pool? Stored credentials are kept to avoid affecting other consumers.',
      strategy: 'Selection order',
      strategyPriority: 'Priority first',
      strategyRoundRobin: 'Round robin',
      priorityHint: 'Lower numbers run first.',
      parallelPool: 'Concurrent dispatch for this pool',
      parallelPoolHint: 'Keys marked “Join concurrency” share simultaneous requests. Unmarked keys only take over after a failure.',
      parallelEnabled: 'Enable multi-key concurrent dispatch',
      parallelStrategy: 'Distribution',
      strategyFill: 'Fill first (next key when full)',
      strategyBalance: 'Even spread (least busy first)',
      parallelWait: 'Full-load wait',
      parallelWaitHint: '0 = fail immediately. Applies when every target key is at its cap.',
      parallelEligible: 'Participating keys',
      parallelNone: 'No key is marked for concurrency; this pool stays single-key.',
      parallelIgnoresOrder: 'Concurrent mode ignores selection order and “switch every N calls”.',
      maxConcurrency: 'Max concurrency',
      maxConcurrencyHint: '0 = unlimited. Counted across every conversation.',
      parallelKey: 'Join concurrency',
      parallelKeyHint: 'May serve requests while other keys are also in flight.',
      inFlightShort: 'in flight',
      unitConcurrent: 'requests',
      securityTitle: 'Testing & security',
      allowReveal: 'Allow full-key display',
      timeout: 'Probe timeout',
      concurrency: 'Concurrent probes',
      testCost: 'Tests send a minimal model request and may incur usage charges.',
      revealConfirm: 'Display this key in plaintext for 30 seconds? Do not share a screenshot of it.',
      saved: 'Saved',
      testFinished: 'Test finished',
      manualHint: 'Manual failure marks expire after the configured cooldown; clear them to restore sooner.',
      addKey: 'Add a key',
      orderHint: 'Drag to reorder; higher rows run first. Changes save themselves.',
      dragKey: 'Drag to change priority',
      moveUp: 'Move up',
      moveDown: 'Move down',
      advanced: 'Manual status',
      minutesHint: '300 minutes = 5 hours.',
      settingsHint: 'Rotation, fallback and security',
      statusHint: 'Stored and eligible does not mean connectivity has been tested.',
      maxKeys: 'Key limit reached',
      keysTab: 'Keys',
      settingsTab: 'Settings',
      reportTab: 'Test report',
      allPools: 'All pools',
      allPoolsHint: 'All pools: every key below, global settings in Settings.',
      unitSecond: 's',
      unitTimes: 'times',
      unitKeys: 'keys',
      saveBeforeTest: 'Save your edits before testing.',
      minuteUnit: 'minutes',
      successCalls: 'Successful calls',
      renameHint: 'Double-click to rename; Enter saves, Escape cancels.',
      untested: 'Not tested',
      noEligible: 'Running · no eligible keys',
      sessionUnknown: 'No current conversation',
      sessionUnused: 'Not used',
      selections: 'selections',
      requests: 'requests',
      currentConversation: 'This conversation',
      usageColumns: 'Picks / calls',
      statusGuide: 'Status & conversation counts',
      reportCompact: 'Last test',
      reportNoneCompact: 'Not tested yet',
      sessionStatsHint: 'Current conversation: selections count first use and key handovers; requests count adapter calls, including retries. Manual tests excluded. Old pick counts are not converted.',
      cooling: 'temporarily limited',
      currentKey: 'Selected for this conversation',
      sendingKey: 'Request in progress',
      activityHint: 'Pale green background and border: selected key or request in progress.',
      cooldownTiming: 'Temporary cooldown timing',
      quotaTiming: 'Quota cooldown timing',
      durationMode: 'After a duration',
      timeMode: 'At a daily time',
      customTime: 'Custom daily time (local)',
      testedAt: 'Tested at',
      testStartedAt: 'Started at',
      testFinishedAt: 'Finished at',
      dailyMidnight: 'Daily at 00:00',
      dailyMorning: 'Daily at 08:00',
      dailyHint: 'Uses the next selected time in the host machine’s local timezone. Existing deadlines stay unchanged; auto re-admission still follows the switch below. Provider Retry-After is never shortened.',
      probeModel: 'Test model',
      probeModelAuto: 'Automatic (first configured model)',
      probeInterval: 'Minimum test spacing',
      probeHint: 'Free models: use one worker and at least 3 seconds between starts. Timeout is inconclusive, not an invalid key.',
      outcomeRateLimit: 'Temporarily rate-limited',
      testAgain: 'Test again',
      enabledPool: 'Enabled',
      poolTest: 'Test this pool',
      poolPolicy: 'Rotation policy for this pool',
      poolPolicyHint: 'Leave a field blank to follow the global policy; fill it in and this pool wins.',
      inheritGlobal: 'Inherit global',
      ownValue: 'This pool',
      poolPicker: 'Choose a pool',
      keysSection: 'Keys',
      statusColumn: 'Status',
      callsColumn: 'Calls',
      resultColumn: 'Last test',
      cooldownColumn: 'Cooldown',
      actionsColumn: 'Actions',
      focusCurrent: 'Pool of the current model',
      focusUnknown: 'The model this conversation uses is not known yet, so only pool names are listed.',
      focusShow: 'Show this pool',
      undo: 'Undo changes',
    };
    const zh = {
      title: '多密钥管理',
      chipLabel: '多密钥',
      running: '运行中',
      idle: '未运行',
      usable: '可用',
      exhausted: '额度耗尽',
      unreachable: '无法连接',
      inUse: '正在使用',
      empty: '还没有配置任何密钥池。',
      emptyHint: '打开 设置 → 多密钥管理，选择供应商并逐条填写密钥。',
      refresh: '刷新',
      close: '关闭',
      pollAll: '测试全部密钥',
      polling: '测试中…',
      revealing: '读取中…',
      hide: '隐藏',
      report: '上次轮询',
      reportNone: '尚未轮询过。',
      reportOf: '共测试',
      duration: '耗时',
      median: '中位延迟',
      aborted: '已提前停止',
      fallback: '兜底模型',
      fallbackOn: '已启用',
      fallbackOff: '未启用',
      backend: '密钥存储',
      storageHost: '宿主凭据库',
      storageSealed: '本地加密存储',
      outcomeOk: '测试通过',
      outcomeQuota: '额度耗尽',
      outcomeAuth: '认证失败',
      outcomeUnreachable: '无法连接',
      outcomeError: '未能确认（模型/上游错误）',
      pool: '池',
      keys: '把密钥',
      provider: '供应商',
      priority: '优先级',
      cooldown: '冷却剩余',
      disabled: '已禁用',
      addPool: '新建密钥池',
      poolName: '池名称',
      pasteKeys: '密钥列表',
      pasteKeysHint: '每行一把密钥。\n名称 = sk-…\nsk-…\n\n名称可省略；除非你主动点击，密钥不会以完整形式再次显示。',
      save: '保存',
      saving: '保存中…',
      needPoolName: '请填写池名称。',
      needProvider: '请选择供应商。',
      needKeys: '至少粘贴一把密钥。',
      noProviders: '还没有注册任何供应商 —— 请先在 设置 → 模型 里配置一个。',
      openSettings: '打开设置',
      markUnreachable: '标记为无法连接',
      markExhausted: '标记为额度耗尽',
      clearState: '清除状态',
      pause: '暂停',
      resume: '启用',
      pausedBadge: '已暂停',
      manual: '手动',
      expandHint: '展开编辑该密钥',
      keyName: '名称',
      keyNameHint: '主账号',
      keyValue: 'API 密钥',
      keyValueKeep: '留空则保留已存储的值',
      keyValueMissing: '尚未存储值 —— 请粘贴一个',
      noValue: '未存储值',
      test: '测试',
      testing: '测试中…',
      reveal: '完全展示',
      removeKey: '删除',
      noModels: '该供应商没有可用模型',
      policy: '全局轮询策略（默认）',
      policyScope: '作用于没有自己设置的池，可在池页面逐项覆盖',
      cooldownMs: '连接失败冷却（分钟）',
      cooldownMsHint: '临时限流与凭据故障；上游超时、5xx 不判坏密钥',
      cooldownMaxMs: '递增冷却上限',
      quotaCooldownMs: '额度耗尽冷却（分钟）',
      quotaCooldownMsHint: '额度用尽后搁置多久再试',
      switchEveryCalls: '每 N 次调用切换密钥',
      switchEveryCallsHint: '0 = 关闭；N = 连续成功 N 次后换下一把',
      maxSwitchesPerStep: '单次请求最多尝试密钥数',
      maxSwitchesHint: '0 = 不限制，尝试池内全部密钥',
      requeueAfterCooldown: '冷却到期后允许再次轮询该密钥',
      requeueHint: '额度定期重置、或按分钟限流时需要',
      modelBound: '按模型隔离密钥失效状态',
      modelBoundHint: '每个模型独立记录失效与冷却，换用另一模型时会重新尝试所有密钥；手动标记仍对全部模型生效。',
      modelBoundShort: '按模型隔离',
      fallbackEnable: '所有密钥都失效时使用兜底模型',
      fallbackHint: '选一个不同供应商的路由，兜底才真正独立。',
      fallbackClear: '关闭兜底',
      model: '模型',
      revealWarning: '完全展示会把明文交给本机上任何能访问该本地端口的进程。',
      unavailable: '宿主桥不可用。',
      failed: '请求失败',
      since: '最近使用',
      never: '从未',
      subtitle: '自动故障切换，每一把密钥都可独立管理。',
      loading: '正在连接宿主…',
      bridgeMissing: '宿主接口尚未加载。请完全退出并重启 DeepSeek Harness，再刷新此页面。',
      conflict: '配置已被其他窗口修改，已加载最新版本。请检查后重新保存。',
      poolExists: '此池名称或供应商已存在，请在现有池中追加密钥。',
      addKeys: '追加密钥',
      removePool: '删除池',
      confirmRemove: '将此密钥移出轮换并删除已存储的值？',
      confirmPool: '删除此池？为避免影响其他使用方，已存储的凭据会保留。',
      strategy: '选择顺序',
      strategyPriority: '优先级优先',
      strategyRoundRobin: '逐次轮换',
      priorityHint: '数值越小，越先使用。',
      parallelPool: '本池并发调度',
      parallelPoolHint: '勾选“参与并发”的密钥会共同分担同时请求；未勾选的密钥只在失败后接管。',
      parallelEnabled: '开启多密钥并发调度',
      parallelStrategy: '分配策略',
      strategyFill: '填满优先（到上限再用下一把）',
      strategyBalance: '均分（优先最少在途）',
      parallelWait: '满载最长等待',
      parallelWaitHint: '0 = 立即失败；目标密钥都达到并发上限时最多等待这么久。',
      parallelEligible: '参与并发的密钥',
      parallelNone: '没有密钥勾选参与并发，本池按单密钥调度。',
      parallelIgnoresOrder: '并发模式不参与“选择顺序”和“每 N 次切换”的决策。',
      maxConcurrency: '最大并发',
      maxConcurrencyHint: '0 = 不限；按所有对话合计。',
      parallelKey: '参与并发',
      parallelKeyHint: '允许该密钥与其他密钥同时处理请求。',
      inFlightShort: '在途',
      unitConcurrent: '个请求',
      securityTitle: '测试与安全',
      allowReveal: '允许完整展示密钥',
      timeout: '测试超时',
      concurrency: '同时测试的密钥数',
      testCost: '测试会发送一次最小模型请求，可能产生用量费用。',
      revealConfirm: '将明文展示 30 秒？请勿分享包含密钥的截图。',
      saved: '已保存',
      testFinished: '测试完成',
      manualHint: '手动标记会在设定的冷却时间后到期，也可提前清除状态。',
      addKey: '添加一把密钥',
      orderHint: '拖动左侧手柄排序，越靠上越先使用，自动保存',
      dragKey: '拖动调整优先级',
      moveUp: '上移',
      moveDown: '下移',
      advanced: '手动状态',
      minutesHint: '300 分钟 = 5 小时',
      settingsHint: '轮换、兜底与安全设置',
      statusHint: '可用表示已存储且可参与轮换，不代表已通过连接测试。',
      maxKeys: '已达到密钥数量上限',
      keysTab: '密钥',
      settingsTab: '设置',
      reportTab: '测试报告',
      allPools: '全部',
      allPoolsHint: '所有轮询池：密钥页显示全部密钥，设置页为全局设置。',
      unitSecond: '秒',
      unitTimes: '次',
      unitKeys: '把',
      saveBeforeTest: '请先保存修改，再测试这把密钥。',
      minuteUnit: '分钟',
      successCalls: '成功调用',
      renameHint: '双击重命名；回车保存，Esc 取消。',
      untested: '未测试',
      noEligible: '已运行 · 暂无可用密钥',
      sessionUnknown: '无当前对话',
      sessionUnused: '未使用',
      selections: '次选用',
      requests: '次请求',
      currentConversation: '当前对话',
      usageColumns: '选用 / 请求',
      statusGuide: '状态与会话统计说明',
      reportCompact: '上次测试',
      reportNoneCompact: '尚未测试',
      sessionStatsHint: '当前对话：首次接管或切换密钥计一次选用；请求统计模型适配器调用（含失败重试），不含手动测试。旧选钥次数不折算为切换次数。',
      cooling: '临时冷却',
      currentKey: '当前对话选用',
      sendingKey: '正在请求',
      activityHint: '淡绿色背景与边框：当前选用或正在请求的密钥。',
      cooldownTiming: '临时冷却方式',
      quotaTiming: '额度耗尽冷却方式',
      durationMode: '按时长冷却',
      timeMode: '按时间点冷却',
      customTime: '自定义每日时间点（本机时区）',
      testedAt: '测试时间',
      testStartedAt: '开始时间',
      testFinishedAt: '完成时间',
      dailyMidnight: '每日 00:00',
      dailyMorning: '每日 08:00',
      dailyHint: '按宿主本机时区，冷却至下一个指定时刻。已开始的冷却不改写；到期自动重新加入仍由下方开关控制，不缩短供应商的等待提示。',
      probeModel: '测试模型',
      probeModelAuto: '自动（已配置的第一个模型）',
      probeInterval: '测试启动间隔',
      probeHint: '免费模型建议单并发、启动间隔至少 3 秒。超时仅表示未能确认，不代表密钥失效。',
      outcomeRateLimit: '临时限流',
      testAgain: '再次测试',
      enabledPool: '启用',
      poolTest: '测试该池',
      poolPolicy: '本池轮询策略',
      poolPolicyHint: '留空即跟随全局策略；填写后以本池的值为准。',
      inheritGlobal: '跟随全局',
      ownValue: '本池独立',
      poolPicker: '选择轮询池',
      keysSection: '密钥',
      statusColumn: '状态',
      callsColumn: '调用',
      resultColumn: '测试结果',
      cooldownColumn: '冷却',
      actionsColumn: '操作',
      focusCurrent: '当前模型所在池',
      focusUnknown: '尚未确定当前对话模型所在的池，仅显示池名称。',
      focusShow: '查看该池',
      undo: '撤销更改',
    };

    // ------------------------------------------------------------ style + css
    //
    // One stylesheet per plugin run, inserted through `ctx.effect` so HMR and
    // plugin removal take it away again. Only theme tokens are referenced for
    // colour, so light/dark switching costs nothing.
    //
    // Note the escaped `\${...}` below: this is a JavaScript template literal,
    // and an unescaped `${` would be read as an interpolation.
    const CSS = `
/* ============================================================================
   dsh-multi-key — browser half stylesheet

   One design system for every width the host renders this page at: a 260px
   settings rail, the plugin's own row page, and everything in between.

   House rules:
     * colour comes from theme tokens (--dsw-alias-*) only;
     * one control height (30px), one radius scale (6 / 10 / 14), one spacing
       rhythm (4 / 8 / 12 / 16 / 24 / 32);
     * alignment is explicit: every label shares a baseline with its control,
       every row shares a grid;
     * status is colour + word + dot, never colour alone.
   ========================================================================= */

/* ------------------------------------------------------------- foundations */
.dsh-mk-body{box-sizing:border-box;width:100%;min-width:0;max-width:1080px;align-self:stretch;flex:none;
  margin:0 auto;padding:24px max(8px,2.5%) 36px;display:flex;flex-direction:column;gap:20px;
  font-size:13px;line-height:1.45;color:var(--dsw-alias-label-primary);container-type:inline-size}

/* ----------------------------------------------------------- theme roles
   The host's light theme paints --dsw-alias-bg-layer-1 and --dsw-alias-bg-layer-2
   with the same colour, so any control that takes its fill from layer-2 turns
   invisible on a white page. Everything below is mixed from tokens instead of
   being a literal: the result stays inside the host's palette, follows a user
   theme, and works in light and dark without a second definition. The same
   arithmetic fixes state text — #22c55e on white is barely 2:1, so the readable
   version of that state is the token mixed toward label-primary.
   Scoped to this plugin's surfaces so activation never writes global theme
   roles onto the host's body element. */
:where(.dsh-mk-body,.dsh-mk-chip,.dsh-mk-pop,.dsh-mk-scrim){
  --dsh-mk-fill:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dsw-alias-bg-layer-1));
  --dsh-mk-fill-strong:color-mix(in srgb,var(--dsw-alias-label-primary) 11%,var(--dsw-alias-bg-layer-1));
  --dsh-mk-line:color-mix(in srgb,var(--dsw-alias-label-primary) 13%,transparent);
  --dsh-mk-line-soft:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);
  --dsh-mk-ink-ok:color-mix(in srgb,var(--dsw-alias-state-success-primary) 58%,var(--dsw-alias-label-primary));
  --dsh-mk-ink-warn:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 58%,var(--dsw-alias-label-primary));
  --dsh-mk-ink-error:color-mix(in srgb,var(--dsw-alias-state-error-primary) 84%,var(--dsw-alias-label-primary));
  --dsh-mk-ink-spent:color-mix(in srgb,var(--dsw-alias-state-error-primary) 58%,var(--dsw-alias-label-secondary));
  --dsh-mk-on-brand:var(--dsw-alias-bg-base)}

.dsh-mk-body [hidden]{display:none!important}
/* The host ships no global border-box reset — each of its own components opts
   in. Everything this plugin draws is sized as a border box, so the
   measurements verified against the fixture are the ones the host renders: a
   content-box button is 2px taller and an icon button 2px wider than declared,
   and seven of them overflow a fixed-width action column. */
.dsh-mk-body,.dsh-mk-body *,.dsh-mk-chip,.dsh-mk-pop,.dsh-mk-pop *{box-sizing:border-box}
.dsh-mk-grow{flex:1;min-width:0}
.dsh-mk-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.dsh-mk-hint{margin:0;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);max-width:74ch}
.dsh-mk-err{margin:0;padding:12px 14px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);
  border-radius:10px;color:var(--dsh-mk-ink-error);font-size:13px;overflow-wrap:anywhere;
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.dsh-mk-warn{margin:0;font-size:12px;color:var(--dsh-mk-ink-warn)}
.dsh-mk-empty{display:flex;flex-direction:column;gap:6px;padding:20px 16px;border:1px dashed var(--dsw-alias-border-l2);
  border-radius:14px;color:var(--dsw-alias-label-secondary);font-size:13px;text-align:center;align-items:center}

/* ---------------------------------------------------------------- page head */
.dsh-mk-intro{display:flex;flex-direction:column;gap:14px}
.dsh-mk-intro-text{min-width:0}
.dsh-mk-intro h2{margin:0;font-size:18px;line-height:24px;font-weight:650;letter-spacing:-.01em}
.dsh-mk-intro p{margin:2px 0 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);max-width:70ch}
.dsh-mk-toolbar{display:flex;align-items:center;gap:16px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}
.dsh-mk-intro-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto}

/* -------------------------------------------------------------------- tabs */
.dsh-mk-tabs{display:flex;gap:2px;border-bottom:0.5px solid var(--dsh-mk-line-soft)}
.dsh-mk-tab{appearance:none;border:0;background:none;font:inherit;font-size:13px;cursor:pointer;
  min-height:36px;padding:0 12px;border-radius:8px 8px 0 0;color:var(--dsw-alias-label-secondary);
  border-bottom:2px solid transparent;margin-bottom:-1px;
  transition:color .16s ease-out,background-color .16s ease-out,border-color .16s ease-out}
@media (hover: hover){.dsh-mk-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsh-mk-fill)}}
.dsh-mk-tab[aria-current="page"]{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:650}
.dsh-mk-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsh-mk-workspace{display:flex;flex-direction:column;gap:20px}

/* ------------------------------------------------------------------ picker */
/* A segmented control has to look like one control. The container is a tinted
   surface and the open tab is the raised one, so the group never dissolves into
   the page the way a layer-2 fill does in light. */
.dsh-mk-pool-picker{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:4px;
  border:0.5px solid var(--dsh-mk-line-soft);border-radius:12px;background:var(--dsh-mk-fill)}
.dsh-mk-pool-tab{display:inline-flex;align-items:center;gap:7px;min-width:0;max-width:100%;height:32px;
  padding:0 12px;border-radius:9px;cursor:pointer;font:inherit;font-size:12px;white-space:nowrap;
  border:0.5px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);
  transition:background-color .16s ease-out,border-color .16s ease-out,color .16s ease-out}
.dsh-mk-pool-tab b{font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis}
.dsh-mk-pool-tab .dsh-mk-count{font-size:11px;font-variant-numeric:tabular-nums}
@media (hover: hover){.dsh-mk-pool-tab:hover{background:var(--dsh-mk-fill-strong);color:var(--dsw-alias-label-primary)}}
.dsh-mk-pool-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-mk-pool-tab[aria-selected="true"]{border-color:var(--dsh-mk-line);
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-1));
  color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgb(0 0 0 / 6%)}
.dsh-mk-pool-tab[aria-selected="true"] b{color:var(--dsw-alias-brand-primary)}

/* ------------------------------------------------------- cards and sections */
.dsh-mk-card{display:flex;flex-direction:column;gap:14px}
.dsh-mk-workspace>.dsh-mk-card,.dsh-mk-card[data-section="report"]{padding:18px 20px;
  border:0.5px solid var(--dsh-mk-line-soft);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}
.dsh-mk-card-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;font-size:14px;font-weight:650}
.dsh-mk-card-head>b{font-size:15px;letter-spacing:-.01em}
.dsh-mk-card-body{display:flex;flex-direction:column;gap:12px}
.dsh-mk-section-title{margin:2px 0 -2px;font-size:12px;font-weight:650;letter-spacing:.02em;
  color:var(--dsw-alias-label-primary);display:flex;align-items:center;gap:10px}
.dsh-mk-section-title>span:first-child{flex:none}
.dsh-mk-section-title::after{content:'';flex:1;height:0.5px;background:var(--dsh-mk-line-soft)}

/* --------------------------------------------------------- the pool's page */
.dsh-mk-pool-facts{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;padding:10px 0;
  border-block:0.5px solid var(--dsh-mk-line-soft);margin:0}
.dsh-mk-stat{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);
  padding:2px 0;white-space:nowrap}
.dsh-mk-stat b{font-weight:650;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.dsh-mk-stat[data-bucket="usable"] b{color:var(--dsh-mk-ink-ok)}
.dsh-mk-stat[data-bucket="cooling"] b{color:var(--dsh-mk-ink-warn)}
.dsh-mk-stat[data-bucket="exhausted"] b{color:var(--dsh-mk-ink-spent)}
.dsh-mk-stat[data-bucket="unreachable"] b{color:var(--dsw-alias-label-secondary)}
.dsh-mk-head-switch{display:inline-flex;align-items:center;gap:8px;font-size:13px;white-space:nowrap;
  color:var(--dsw-alias-label-primary)}
.dsh-mk-probe-picker{display:inline-flex;align-items:center;gap:7px;min-width:0;font-size:11px;
  color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-mk-probe-picker .dsh-mk-input{width:180px;min-height:30px;height:30px}
.dsh-mk-pool-report{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-mk-order-hint{margin:-4px 0 0}
/* A dot is the only colour a status row carries, so it has to survive both
   themes: the host's idle token is #d4d4d4, which all but vanishes on white. */
.dsh-mk-dot{width:8px;height:8px;border-radius:50%;corner-shape:round;flex:none;
  background:color-mix(in srgb,var(--dsw-alias-state-idle-primary) 55%,var(--dsw-alias-label-secondary))}
.dsh-mk-dot[data-on="true"]{background:var(--dsw-alias-state-success-primary)}
.dsh-mk-dot[data-bucket="usable"]{background:var(--dsw-alias-state-success-primary)}
.dsh-mk-dot[data-bucket="cooling"]{background:var(--dsw-alias-state-warn-primary)}
.dsh-mk-dot[data-bucket="exhausted"]{background:var(--dsh-mk-ink-spent)}
.dsh-mk-dot[data-bucket="unreachable"]{background:var(--dsw-alias-label-secondary)}
.dsh-mk-dot[data-bucket="disabled"]{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 38%,transparent)}

/* --------------------------------------------------------------- key rows */
.dsh-mk-keys{display:flex;flex-direction:column;position:relative;isolation:isolate}
.dsh-mk-key-row{display:grid;grid-template-columns:48px minmax(0,1fr) auto;
  grid-template-areas:"lead name actions" "form form form" "limits limits limits" "health health health";
  gap:10px 12px;align-items:center}
.dsh-mk-key{position:relative;border-top:0.5px solid var(--dsh-mk-line-soft);
  background:transparent!important;padding:0}
.dsh-mk-key:last-child{border-bottom:0.5px solid var(--dsh-mk-line-soft)}
.dsh-mk-key-surface{display:flex;flex-direction:column;gap:6px;padding:12px;border-radius:10px;
  background:transparent;position:relative;transform-origin:center;box-shadow:inset 0 0 0 1px transparent;
  transition:scale .16s ease-out,box-shadow .16s ease-out,background-color .16s ease-out}
.dsh-mk-key[data-bucket="exhausted"]>.dsh-mk-key-surface{
  background:color-mix(in srgb,var(--dsh-mk-ink-spent) 7%,var(--dsw-alias-bg-layer-1))}
.dsh-mk-key[data-bucket="cooling"]>.dsh-mk-key-surface{
  background:color-mix(in srgb,var(--dsh-mk-ink-warn) 7%,var(--dsw-alias-bg-layer-1))}
.dsh-mk-key[data-inuse="true"]>.dsh-mk-key-surface{
  background:color-mix(in srgb,var(--dsh-mk-ink-ok) 7%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-success-primary) 26%,transparent)}
.dsh-mk-key[data-paused="true"]>.dsh-mk-key-surface{opacity:.72}

.dsh-mk-key-lead{grid-area:lead;display:flex;align-items:center;gap:6px;min-width:0}
.dsh-mk-key-name-cell{grid-area:name;display:flex;align-items:center;gap:8px;min-width:0}
.dsh-mk-key-form{grid-area:form}
.dsh-mk-key-health{grid-area:health;display:grid;grid-template-columns:auto auto minmax(0,1fr) auto;
  align-items:center;gap:8px 14px;min-width:0}
.dsh-mk-key-health>*{min-width:0}
.dsh-mk-key-health .dsh-mk-test-result{justify-self:start}
.dsh-mk-key-actions-cell{grid-area:actions;display:flex;align-items:center;justify-content:flex-end;
  flex-wrap:wrap;gap:3px;min-width:0}
.dsh-mk-key-status{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:11px;font-weight:650;letter-spacing:.01em}
.dsh-mk-key-status[data-state="usable"],.dsh-mk-key-status[data-state="inUse"]{color:var(--dsh-mk-ink-ok)}
.dsh-mk-key-status[data-state="exhausted"]{color:var(--dsh-mk-ink-spent)}
.dsh-mk-key-status[data-state="cooling"]{color:var(--dsh-mk-ink-warn)}
.dsh-mk-key-status[data-state="unreachable"],.dsh-mk-key-status[data-state="disabled"]{color:var(--dsw-alias-label-secondary)}
.dsh-mk-cell{font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;
  min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-mk-cell-label{display:inline;margin-right:4px;font-weight:400;color:var(--dsw-alias-label-secondary);opacity:.85}
.dsh-mk-empty-cell{opacity:.5}
.dsh-mk-key-cooldown{justify-self:end}
.dsh-mk-icon-btn{width:28px;padding:0}
.dsh-mk-icon-btn svg{width:14px;height:14px;flex:none}

/* name */
.dsh-mk-key-name{display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:100%;font:inherit;font-size:13px;
  font-weight:650;line-height:18px;color:var(--dsw-alias-label-primary);background:none;border:0;padding:2px 4px;
  margin-left:-4px;border-radius:6px;cursor:text;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (hover: hover){.dsh-mk-key-name:hover{background:var(--dsh-mk-fill)}}
.dsh-mk-key-name:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-mk-key-name:disabled{cursor:default;background:none}
.dsh-mk-key[data-inuse="true"] .dsh-mk-key-name{color:var(--dsh-mk-ink-ok)}
.dsh-mk-key[data-paused="true"] .dsh-mk-key-name{color:var(--dsw-alias-label-secondary)}
.dsh-mk-name-input{width:150px;max-width:100%;min-height:28px!important;height:28px;font-size:13px;padding:2px 8px}
.dsh-mk-rank{flex:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;
  font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-mk-key-meta{display:flex;align-items:center;gap:6px;min-width:0}
.dsh-mk-key-lastused{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-mk-badge{display:inline-flex;align-items:center;height:18px;padding:0 8px;border-radius:999px;corner-shape:round;font-size:10px;
  font-weight:600;letter-spacing:.02em;background:var(--dsh-mk-fill);color:var(--dsw-alias-label-secondary);
  border:0.5px solid var(--dsh-mk-line)}
.dsh-mk-badge[data-bucket="exhausted"]{color:var(--dsh-mk-ink-spent);border:1px solid var(--dsh-mk-ink-spent)}

/* credential */
.dsh-mk-key-form{display:flex;align-items:center;gap:6px;min-width:0}
.dsh-mk-secret-field{display:flex;flex:1 1 0;flex-basis:0;min-width:0;flex-direction:row;align-items:center;gap:6px}
.dsh-mk-secret-field>span{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-mk-secret-field>.dsh-mk-input{flex:1 1 0;width:0;min-width:0;font-family:inherit;height:30px;min-height:30px}
.dsh-mk-key-form-actions{display:flex;flex:none;align-items:center;gap:2px}
.dsh-mk-key-form-actions [data-action="up"],.dsh-mk-key-form-actions [data-action="down"],
.dsh-mk-key-form-actions [data-action="reveal"]{width:28px;padding:0;display:inline-flex;align-items:center;justify-content:center}

/* concurrent dispatch: one compact sub-row per key */
.dsh-mk-key-limits{grid-area:limits;display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;min-width:0}
.dsh-mk-limit-field{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:11px;
  color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-mk-limit-field>span:first-child{flex:none}
.dsh-mk-limit-input{width:64px!important;min-width:64px;height:28px;min-height:28px!important;padding:2px 6px;
  text-align:right;font-variant-numeric:tabular-nums}
.dsh-mk-limit-check{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-size:11px;
  color:var(--dsw-alias-label-secondary)}
.dsh-mk-limit-usage{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-label-secondary)}
.dsh-mk-limit-usage[data-full="true"]{color:var(--dsh-mk-ink-warn);font-weight:650}
.dsh-mk-key-limits>.dsh-mk-hint{flex:1 1 220px;min-width:0}

/* meta pills: the same pill language as the pool's status row */
.dsh-mk-meta-chip{display:inline-flex;align-items:center;gap:4px;flex:none;min-height:22px;padding:0 9px;
  border-radius:999px;corner-shape:round;background:var(--dsh-mk-fill);font-size:11px;line-height:22px;
  white-space:nowrap;max-width:100%;overflow-wrap:anywhere}
.dsh-mk-key-priority{color:var(--dsw-alias-label-secondary)}
.dsh-mk-key-cooldown{color:var(--dsh-mk-ink-warn)}
.dsh-mk-test-result{color:var(--dsw-alias-label-secondary)}
.dsh-mk-test-result[data-outcome="untested"]{color:var(--dsw-alias-label-secondary)}
.dsh-mk-meta-chip[data-outcome="ok"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.dsh-mk-meta-chip[data-outcome="quota"]{background:color-mix(in srgb,var(--dsh-mk-ink-spent) 12%,transparent)}
.dsh-mk-meta-chip[data-outcome="rate-limit"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#865800) 12%,transparent)}
.dsh-mk-meta-chip[data-outcome="auth"],.dsh-mk-meta-chip[data-outcome="unreachable"],
.dsh-mk-meta-chip[data-outcome="error"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.dsh-mk-outcome{font-weight:650}
.dsh-mk-outcome[data-outcome="ok"]{color:var(--dsh-mk-ink-ok)}
.dsh-mk-outcome[data-outcome="quota"]{color:var(--dsh-mk-ink-spent)}
.dsh-mk-outcome[data-outcome="rate-limit"]{color:var(--dsh-mk-ink-warn)}
.dsh-mk-outcome[data-outcome="auth"],.dsh-mk-outcome[data-outcome="unreachable"],
.dsh-mk-outcome[data-outcome="error"]{color:var(--dsh-mk-ink-error)}
.dsh-mk-test-result[data-outcome="ok"]{color:var(--dsh-mk-ink-ok)}
.dsh-mk-test-result[data-outcome="quota"]{color:var(--dsh-mk-ink-spent)}
.dsh-mk-test-result[data-outcome="rate-limit"]{color:var(--dsh-mk-ink-warn)}
.dsh-mk-test-result[data-outcome="auth"],.dsh-mk-test-result[data-outcome="unreachable"],
.dsh-mk-test-result[data-outcome="error"]{color:var(--dsh-mk-ink-error)}

/* manual status: a small menu in the actions cell, not a row of its own */
.dsh-mk-manual{position:relative;flex:none}
.dsh-mk-manual>summary{list-style:none;display:inline-flex;align-items:center;justify-content:center;
  width:26px;height:30px;border-radius:8px;cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:15px;
  line-height:1}
.dsh-mk-manual>summary::-webkit-details-marker{display:none}
@media (hover: hover){.dsh-mk-manual>summary:hover{background:var(--dsh-mk-fill);color:var(--dsw-alias-label-primary)}}
.dsh-mk-manual>summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-mk-manual-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:5;width:max-content;max-width:min(260px,70vw);
  display:flex;flex-direction:column;gap:8px;padding:12px;border:0;
  border-radius:12px;background:var(--dsw-alias-bg-layer-1);
  box-shadow:var(--dsw-elevation-panel,0 0 0 0.5px var(--dsh-mk-line),0 12px 32px rgb(0 0 0 / 16%))}
.dsh-mk-manual-menu .dsh-mk-btn{width:100%;justify-content:flex-start}
.dsh-mk-key-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.dsh-mk-probe-message{overflow-wrap:anywhere;flex-basis:100%;margin:0;font-size:11px;
  color:var(--dsw-alias-label-secondary)}
.dsh-mk-reveal{margin-top:8px;padding:12px;border-radius:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
  font-size:12px;word-break:break-all;background:var(--dsh-mk-fill);border:0.5px solid var(--dsh-mk-line)}

/* drag */
.dsh-mk-drag{display:inline-flex;align-items:center;justify-content:center;flex:none;width:26px;height:28px;padding:0;
  border:0;border-radius:6px;background:none;color:var(--dsw-alias-label-secondary);font-size:16px;line-height:1;
  cursor:grab;touch-action:none;user-select:none;-webkit-app-region:no-drag}
@media (hover: hover){.dsh-mk-drag:hover{background:var(--dsh-mk-fill);color:var(--dsw-alias-label-primary)}}
.dsh-mk-drag:active{cursor:grabbing}
.dsh-mk-drag:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-mk-key[data-drop-target="true"]{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;z-index:1}
.dsh-mk-key[data-dragging="true"]{z-index:2;will-change:transform}
.dsh-mk-key[data-grabbed="true"]>.dsh-mk-key-surface,.dsh-mk-key[data-dragging="true"]>.dsh-mk-key-surface{
  scale:1.008;box-shadow:0 10px 28px rgb(0 0 0 / 14%);border-radius:10px;
  outline:1px solid var(--dsw-alias-brand-primary);cursor:grabbing}

/* ------------------------------------------------------- policy settings */
.dsh-mk-pool-policy{display:flex;flex-direction:column;gap:12px;margin-top:4px}
.dsh-mk-pool-policy>.dsh-mk-card-head{gap:12px}
.dsh-mk-pool-policy .dsh-mk-card-body{gap:0}
/* Two columns of settings rows only when each column can hold a row whole;
   below that it is one column, so labels never collide with controls. */
.dsh-mk-policy-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(520px,100%),1fr));gap:0 24px}
/* One settings row: meaning on the left, value on the right, same baseline.
   The control column is a fixed width so every row's input starts at the same
   x; with auto column widths the selects and the plain numbers began 300px
   apart and the block read as three unrelated columns. */
.dsh-mk-policy-row{display:grid;grid-template-columns:minmax(0,1fr) 470px;gap:6px 16px;align-items:center;
  padding:8px 0;border-top:0.5px solid var(--dsh-mk-line-soft)}
.dsh-mk-policy-row:first-child{border-top:0}
.dsh-mk-policy-label{display:flex;flex-direction:row;align-items:baseline;gap:10px;min-width:0}
.dsh-mk-policy-label>span{flex:none;font-size:13px;font-weight:550;color:var(--dsw-alias-label-primary);white-space:nowrap}
.dsh-mk-policy-label>.dsh-mk-hint{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-mk-policy-control{display:flex;flex-wrap:nowrap;align-items:center;justify-content:flex-start;gap:8px;min-width:0}
.dsh-mk-policy-own{display:flex;align-items:center;gap:6px;white-space:nowrap;font-size:11px;
  color:var(--dsw-alias-label-secondary)}
.dsh-mk-timing-fields{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;min-width:0}
.dsh-mk-policy-row .dsh-mk-input{width:130px;min-width:0;max-width:none}
.dsh-mk-policy-row select.dsh-mk-input{width:190px}
.dsh-mk-time-input{width:120px!important}
/* The per-pool page names the inherited rule inside its selects and carries the
   inherited value in the empty field's placeholder, so it needs the wider
   control column; at 190px the select clipped its own option text. */
.dsh-mk-pool-policy .dsh-mk-policy-row{grid-template-columns:minmax(0,1fr) 560px}
.dsh-mk-pool-policy .dsh-mk-policy-row select.dsh-mk-input{width:250px}
.dsh-mk-pool-policy .dsh-mk-policy-row .dsh-mk-timing-fields,.dsh-mk-pool-policy .dsh-mk-policy-row .dsh-mk-policy-control{gap:8px}
.dsh-mk-pool-policy .dsh-mk-policy-row .dsh-mk-input:not(select):not(.dsh-mk-time-input){width:150px}
/* Presets are chips, not captions: a quiet button on a quiet row is invisible
   in light, so the same tinted fill every other chip uses is what makes them
   read as the shortcuts they are. */
.dsh-mk-presets{display:flex;gap:4px;flex:none}
.dsh-mk-presets .dsh-mk-btn{height:26px;min-width:30px;padding:0 8px;font-size:11px;font-weight:550;
  background:var(--dsh-mk-fill);border-color:var(--dsh-mk-line);box-shadow:none}
@media (hover: hover){.dsh-mk-presets .dsh-mk-btn:hover:not(:disabled){background:var(--dsh-mk-fill-strong);border-color:var(--dsh-mk-line)}}

/* ----------------------------------------------------------------- forms */
.dsh-mk-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px}
.dsh-mk-field{display:flex;flex-direction:column;gap:6px;min-width:0;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-mk-field>span{color:var(--dsw-alias-label-primary);font-size:12px}
/* Values sit at their natural width; only the credential row stretches. */
.dsh-mk-field>.dsh-mk-input{max-width:240px}
/* The credential input is the row's content and stretches; only value fields
   sit at their natural width. */
.dsh-mk-secret-field>.dsh-mk-input{max-width:none}
/* Units are spelled out beside the number, never left to the label. */
.dsh-mk-unit{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-mk-field-row{display:flex;align-items:center;gap:8px;min-width:0}
.dsh-mk-field-row .dsh-mk-input{max-width:240px;flex:1 1 120px;width:auto}
/* Scope first: the pool picker owns the row above the page tabs. */
.dsh-mk-scopebar{display:flex;align-items:center;gap:12px 16px;flex-wrap:wrap;width:100%}
.dsh-mk-scopebar .dsh-mk-pool-picker{flex:1 1 320px}
.dsh-mk-input{box-sizing:border-box;width:100%;min-height:32px;padding:6px 9px;border-radius:8px;font:inherit;
  font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);
  border:0.5px solid var(--dsh-mk-line);transition:border-color .16s ease-out,box-shadow .16s ease-out}
/* Selects lose the platform arrow and use one quiet chevron, so the controls
   in a row look like one family. The stroke is artwork, not a theme colour. */
select.dsh-mk-input{appearance:none;-webkit-appearance:none;padding-right:32px;cursor:pointer;
  background-repeat:no-repeat;background-position:right 11px center;background-size:12px 12px;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 4.5 6 8l3.5-3.5' fill='none' stroke='%238a94a3' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}
select.dsh-mk-input:disabled{cursor:default}
.dsh-mk-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:1}
@media (hover: hover){.dsh-mk-input:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent)}}
.dsh-mk-input:focus-visible{outline:0;border-color:var(--dsw-alias-brand-primary);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.dsh-mk-input:disabled{opacity:.6;cursor:default}
.dsh-mk-textarea{resize:vertical;min-height:96px;line-height:1.6}
.dsh-mk-check{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--dsw-alias-label-primary)}
.dsh-mk-check input{flex:none;margin:0}
.dsh-mk-check input[type="checkbox"]:not(.dsh-mk-switch){width:15px;height:15px;cursor:pointer;
  accent-color:var(--dsw-alias-brand-primary)}
/* A section's own save bar: one hairline, right-aligned. */
.dsh-mk-card-body>.dsh-mk-key-form-actions{width:100%;justify-content:flex-end;
  border-top:0.5px solid var(--dsh-mk-line-soft);padding-top:12px}
/* One exception to the stacked field: the credential row stays inline at every
   width, so its label and its input share a baseline. */
.dsh-mk-field.dsh-mk-secret-field{flex-direction:row;align-items:center;gap:10px}
.dsh-mk-secret-field>.dsh-mk-input{width:0;min-width:0;flex:1 1 0}

/* buttons */
.dsh-mk-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-shrink:0;
  height:30px;padding:0 11px;border-radius:8px;font:inherit;font-size:12px;font-weight:550;cursor:pointer;
  border:0.5px solid var(--dsh-mk-line);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  white-space:nowrap;box-shadow:0 1px 2px rgb(0 0 0 / 4%);
  transition:background-color .16s ease-out,border-color .16s ease-out,color .16s ease-out,box-shadow .16s ease-out}
.dsh-mk-btn:active:not(:disabled){transform:translateY(.5px)}
.dsh-mk-btn:disabled{opacity:.5;cursor:default}
.dsh-mk-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-mk-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);
  color:var(--dsh-mk-on-brand);font-weight:650;box-shadow:0 1px 2px rgb(0 0 0 / 12%)}
.dsh-mk-btn-primary:disabled{background:var(--dsh-mk-fill);border-color:var(--dsh-mk-line-soft);
  color:var(--dsw-alias-label-secondary);filter:none;opacity:1}
.dsh-mk-btn-quiet{height:30px;padding:0 10px;background:none;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.dsh-mk-add-key{align-self:flex-start;border-width:1px;border-style:dashed;border-color:var(--dsh-mk-line);background:none;color:var(--dsw-alias-label-secondary)}
@media (hover: hover){
  .dsh-mk-btn:hover:not(:disabled){background:var(--dsh-mk-fill);
    border-color:color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent);
    box-shadow:0 2px 6px rgb(0 0 0 / 8%)}
  .dsh-mk-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);
    filter:brightness(1.06)}
  .dsh-mk-btn-quiet:hover:not(:disabled){background:var(--dsh-mk-fill);color:var(--dsw-alias-label-primary)}
  .dsh-mk-btn-danger:hover:not(:disabled){border-color:var(--dsw-alias-state-error-primary);
    color:var(--dsw-alias-state-error-primary);
    background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
  .dsh-mk-add-key:hover:not(:disabled){color:var(--dsw-alias-label-primary);
    border-color:color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent);
    background:var(--dsh-mk-fill)}
}

/* the switch: one control, label and knob on the same line */
.dsh-mk-switch{appearance:none;-webkit-appearance:none;position:relative;flex:none;margin:0!important;
  width:36px;height:20px;padding:0;border-radius:999px;corner-shape:round;cursor:pointer;background:var(--dsh-mk-fill);
  border:0.5px solid var(--dsh-mk-line);vertical-align:middle;
  transition:background-color .16s ease-out,border-color .16s ease-out}
.dsh-mk-switch::after{content:'';position:absolute;top:1.5px;left:1.5px;width:16px;height:16px;border-radius:50%;corner-shape:round;
  background:var(--dsw-alias-bg-base);box-shadow:0 1px 2px rgb(0 0 0 / 18%);
  transition:transform .16s ease-out,background-color .16s ease-out}
.dsh-mk-switch:checked{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dsh-mk-switch:checked::after{transform:translateX(16px);background:var(--dsh-mk-on-brand)}
.dsh-mk-switch:disabled{opacity:.5;cursor:default}
.dsh-mk-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}

/* --------------------------------------------------------- create a pool */
.dsh-mk-create{display:flex;flex-direction:column;gap:12px;padding:16px;border:0.5px solid var(--dsw-alias-border-l1);
  border-radius:14px;background:var(--dsw-alias-bg-layer-1)}
.dsh-mk-create[hidden]{display:none!important}
.dsh-mk-drafts{display:flex;flex-direction:column;gap:10px;grid-column:1/-1}
.dsh-mk-draft-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px}
.dsh-mk-draft-row{display:grid;grid-template-columns:26px minmax(0,1fr) minmax(0,1.4fr) 32px;gap:12px;align-items:end}
.dsh-mk-draft-row>.dsh-mk-rank{align-self:center}
.dsh-mk-form-actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px;grid-column:1/-1}
.dsh-mk-import{margin:0}
.dsh-mk-import>summary{cursor:pointer;list-style:none;display:inline-flex;align-items:center;gap:8px;
  font-size:13px;color:var(--dsw-alias-label-primary);min-height:30px}
.dsh-mk-import>summary::-webkit-details-marker{display:none}
@media (hover: hover){.dsh-mk-import>summary:hover{color:var(--dsw-alias-brand-primary)}}

/* ---------------------------------------------------------------- report */
.dsh-mk-summary{display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;
  color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-mk-report-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:7px 0;
  border-bottom:0.5px solid var(--dsh-mk-line-soft)}
.dsh-mk-report-time{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-secondary);
  font-variant-numeric:tabular-nums}
/* Inside the summary the times belong on their own line, not glued to the tally. */
.dsh-mk-summary .dsh-mk-report-time{display:block;margin-left:0}
.dsh-mk-tag{display:inline-flex;align-items:center;height:22px;padding:0 10px;border-radius:999px;corner-shape:round;font-size:11px;
  background:var(--dsh-mk-fill);color:var(--dsw-alias-label-secondary);border:0.5px solid var(--dsh-mk-line)}
/* The plaintext block itself is styled once, with the credential row. */
.dsh-mk-eye{width:16px;height:16px;pointer-events:none}
.dsh-mk-status-guide{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:6px 24px;
  padding-top:12px;border-top:0.5px solid var(--dsh-mk-line-soft)}
.dsh-mk-status-guide h3{grid-column:1/-1;margin:0;font-size:13px;font-weight:650}
.dsh-mk-status-guide p{margin:0}

/* ------------------------------------------------------- modal variant */
.dsh-mk-scrim{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-start;justify-content:center;
  padding:64px 16px 16px;background:transparent}
.dsh-mk-panel{width:min(720px,100%);max-height:calc(100vh - 96px);overflow:auto;
  border:0;border-radius:16px;background:var(--dsw-alias-bg-overlay);
  color:var(--dsw-alias-label-primary);
  box-shadow:var(--dsw-elevation-prominent,0 0 0 0.5px var(--dsh-mk-line),0 24px 64px rgb(0 0 0 / 24%))}
.dsh-mk-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:12px;padding:16px 20px;
  border-bottom:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay)}
.dsh-mk-head h2{margin:0;font-size:15px;font-weight:650;flex:1}

/* --------------------------------------------------------------- chip */
.dsh-mk-chip{display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 12px;border-radius:999px;corner-shape:round;
  border:0.5px solid var(--dsh-mk-line);background:var(--dsh-mk-fill);color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;
  transition:background-color .16s ease-out,color .16s ease-out,border-color .16s ease-out}
@media (hover: hover){.dsh-mk-chip:hover{background:var(--dsh-mk-fill-strong);color:var(--dsw-alias-label-primary);
  border-color:color-mix(in srgb,var(--dsw-alias-label-primary) 22%,transparent)}}
.dsh-mk-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}

/* --------------------------------------------------------- status popover */
.dsh-mk-pop-layer{position:fixed;inset:0;z-index:60;pointer-events:none;border:0;padding:0;margin:0;width:100%;
  height:100%;max-width:none;max-height:none;background:transparent;overflow:visible}
.dsh-mk-pop-layer::backdrop{background:transparent;backdrop-filter:none}
.dsh-mk-pop{position:fixed;right:auto;margin:0;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;
  pointer-events:auto;width:min(350px,calc(100vw - 24px));border:0;
  border-radius:14px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  box-shadow:var(--dsw-elevation-prominent,0 0 0 0.5px var(--dsh-mk-line),0 16px 44px rgb(0 0 0 / 20%));font-size:13px}
.dsh-mk-pop-head{display:flex;align-items:center;gap:8px;padding:10px 12px;
  border-bottom:0.5px solid var(--dsh-mk-line-soft);flex:none}
.dsh-mk-pop-head b{flex:1;font-size:13px;font-weight:650}
.dsh-mk-pop-body{display:flex;flex-direction:column;gap:2px;padding:6px 12px}
.dsh-mk-pop-session{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:3px 12px 5px;
  color:var(--dsw-alias-label-secondary);font-size:11px;flex:none}
.dsh-mk-pop-pools{min-height:0;overflow:auto;overscroll-behavior:contain}
.dsh-mk-pop-row{display:flex;align-items:center;gap:8px;min-height:24px;padding:2px 6px;margin-inline:-6px;
  border:1px solid transparent;border-radius:8px}
.dsh-mk-pop-row:has(.dsh-mk-pop-key){display:grid;grid-template-columns:14px minmax(0,1fr) auto;gap:6px;min-height:28px}
/* The legend is a grid, whatever .dsh-mk-pop-row says: five counts must never
   widen the card. */
.dsh-mk-pop-row.dsh-mk-pop-totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px 8px;
  margin-inline:0;padding:7px 12px;border:0;border-radius:0;border-bottom:0.5px solid var(--dsh-mk-line-soft)}
.dsh-mk-legend{min-width:0;overflow:hidden}
.dsh-mk-pop-row[data-current="true"]{
  background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,var(--dsw-alias-bg-layer-1));
  border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent)}
.dsh-mk-pop-pool{font-size:12px;gap:8px}
.dsh-mk-pop-pool b{font-weight:650}
.dsh-mk-pop-key{display:flex;flex-direction:row;align-items:center;gap:5px;min-width:0;flex:1}
.dsh-mk-pop-key>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-mk-pop-key>small{flex:none;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-mk-pop-key[data-inuse="true"]>span{font-weight:650;color:var(--dsh-mk-ink-ok)}
.dsh-mk-pop-model{flex:0 1 auto;min-width:0;max-width:118px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-mk-pop-focus{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;padding-right:4px}
.dsh-mk-session-usage{display:inline-flex;align-items:center;gap:12px;min-width:72px;justify-content:flex-end;
  font-size:11px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.dsh-mk-usage-head{display:inline-flex;align-items:center;gap:12px}
.dsh-mk-usage-col{display:inline-flex;align-items:center;justify-content:flex-end;gap:3px;min-width:24px;
  font-size:11px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.dsh-mk-usage-col svg{width:11px;height:11px;opacity:.8;flex:none}
.dsh-mk-count{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.dsh-mk-count b{color:var(--dsw-alias-label-primary);font-weight:650}
.dsh-mk-legend{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.dsh-mk-pop-foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:9px 12px;
  border-top:0.5px solid var(--dsh-mk-line-soft);color:var(--dsw-alias-label-secondary);font-size:12px;flex:none}
.dsh-mk-pop-test-summary{font-size:11px;overflow-wrap:anywhere}
.dsh-mk-pop .dsh-mk-err{margin:0;padding:8px 12px;border:0;border-radius:0;background:none;font-size:12px}
.dsh-mk-key-activity{position:relative;display:inline-flex;align-items:center;justify-content:center;
  width:14px;height:14px;flex:none;color:var(--dsh-mk-ink-ok)}
.dsh-mk-key-activity::after{content:'';animation:none}
.dsh-mk-key-activity .dsh-mk-dot{width:7px;height:7px}

/* --------------------------------------------------- responsive ladder */
@container (max-width:760px){
  .dsh-mk-intro p{max-width:none}
  .dsh-mk-key-row{grid-template-columns:46px minmax(0,1fr);
    grid-template-areas:"lead name" "form form" "limits limits" "health health" "actions actions"}
  .dsh-mk-key-health{display:flex;flex-wrap:wrap;gap:8px 14px}
  .dsh-mk-key-cooldown{margin-left:auto}
  .dsh-mk-key-actions-cell{justify-content:flex-end}
}
@container (max-width:660px){
  .dsh-mk-policy-row,.dsh-mk-pool-policy .dsh-mk-policy-row{grid-template-columns:1fr;gap:10px;align-items:stretch}
  .dsh-mk-policy-control{justify-content:flex-start;flex-wrap:wrap}
  .dsh-mk-policy-row .dsh-mk-input{width:auto;max-width:none;flex:1 1 160px}
  .dsh-mk-policy-row select.dsh-mk-input,
  .dsh-mk-pool-policy .dsh-mk-policy-row select.dsh-mk-input{width:auto;flex:1 1 150px}
  .dsh-mk-pool-policy .dsh-mk-policy-row .dsh-mk-input:not(select):not(.dsh-mk-time-input){width:auto}
}
@container (max-width:520px){
  .dsh-mk-intro{align-items:flex-start}
  .dsh-mk-workspace>.dsh-mk-card,.dsh-mk-card[data-section="report"]{padding:14px}
  .dsh-mk-section-title{flex-wrap:wrap}
  .dsh-mk-section-title>.dsh-mk-hint{flex:1 1 100%;order:3}
  .dsh-mk-intro-actions{width:100%}
  .dsh-mk-intro h2{font-size:20px}
  .dsh-mk-probe-picker{width:100%}
  .dsh-mk-probe-picker .dsh-mk-input{flex:1;width:auto;min-width:0}
  .dsh-mk-key-name-cell{flex-wrap:wrap}
  .dsh-mk-pool-picker{padding:4px;gap:4px}
  .dsh-mk-pool-tab{height:32px;padding:0 10px;font-size:12px}
  .dsh-mk-key-surface{padding:12px 14px}
  .dsh-mk-key-foot-actions{margin-left:0}
}
@container (max-width:380px){
  .dsh-mk-key-surface{padding:10px 12px}
  .dsh-mk-key-form-actions [data-action="up"],.dsh-mk-key-form-actions [data-action="down"],
  .dsh-mk-key-form-actions [data-action="reveal"]{width:26px}
}
@container (max-width:420px){
  .dsh-mk-draft-row{grid-template-columns:24px minmax(0,1fr) 32px}
  .dsh-mk-draft-row>label{grid-column:2}
}
/* The popover is a top-layer card, so its own narrow case follows the viewport. */
@media (max-width:420px){
  .dsh-mk-pop-row.dsh-mk-pop-totals{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (prefers-reduced-motion: reduce){
  .dsh-mk-btn,.dsh-mk-input,.dsh-mk-tab,.dsh-mk-pool-tab,.dsh-mk-chip,.dsh-mk-switch,.dsh-mk-switch::after,
  .dsh-mk-key-surface,.dsh-mk-key-surface::before{transition:none}
  .dsh-mk-key-grab,.dsh-mk-key[data-grabbed="true"]>.dsh-mk-key-surface,
  .dsh-mk-key[data-dragging="true"]>.dsh-mk-key-surface{scale:1!important}
}

/* --------------------------------------------------------------- tokens */
/* "Rejected after use" has no semantic token of its own; --dsh-mk-ink-spent
   is derived from the error token in the role block above, so it needs no
   second definition for dark and no literal colour here. */

/* popover controls keep their compact size */
.dsh-mk-pop-head .dsh-mk-btn{width:26px;height:26px;padding:0;font-size:16px;line-height:1}
.dsh-mk-pop .dsh-mk-btn{height:26px;padding:0 10px;font-size:12px;background:var(--dsw-alias-bg-layer-1);
  border-color:var(--dsh-mk-line);color:var(--dsw-alias-label-primary)}
/* A quiet button stays quiet: the generic rule above would draw a box around
   the close cross and the pool picker's chips. */
.dsh-mk-pop .dsh-mk-btn-quiet{background:transparent;border-color:transparent}
@media (hover: hover){
  .dsh-mk-pop .dsh-mk-btn:hover:not(:disabled){background:var(--dsh-mk-fill);border-color:var(--dsh-mk-line)}
  .dsh-mk-pop .dsh-mk-btn-quiet:hover:not(:disabled){background:var(--dsh-mk-fill);border-color:var(--dsh-mk-line-soft)}
}
.dsh-mk-pop-foot .dsh-mk-btn{font-size:12px}
.dsh-mk-manual>summary,.dsh-mk-key-priority,.dsh-mk-key-cooldown{font-size:11px}
`;

    function insertStyles(ctx) {
      const tag = document.createElement('style');
      tag.setAttribute('data-dsh-multi-key', '');
      tag.textContent = CSS;
      document.head.appendChild(tag);
      return () => {
        try {
          tag.remove();
        } catch {
          // the document may already be gone
        }
      };
    }

    // ------------------------------------------------------------- locale
    function activeLocale(ctx) {
      try {
        const snapshot = ctx.locale?.getSnapshot?.();
        if (snapshot && typeof snapshot.active === 'string' && snapshot.active !== '') return snapshot.active;
      } catch {
        // fall through
      }
      const fromNavigator = Array.isArray(navigator?.languages) && navigator.languages[0];
      return typeof fromNavigator === 'string' && fromNavigator !== '' ? fromNavigator : 'en';
    }

    function translator(ctx, dict) {
      const locale = activeLocale(ctx);
      const table = String(locale).toLowerCase().startsWith('zh') ? zh : en;
      return (key) => (table[key] ?? dict?.[key] ?? key);
    }

    /** The same translator without a context, for tests and the debug seam. */
    function translate(locale) {
      const table = String(locale ?? 'en').toLowerCase().startsWith('zh') ? zh : en;
      return (key) => (table[key] ?? key);
    }

    /**
     * Turn a pasted block into key records.
     *
     * One key per line, optionally prefixed with a name and `=` or `,`. The
     * credential ref is derived from the pool name and the line position, so a
     * user never has to invent a POSIX-identifier-shaped credential name.
     *
     * @param {string} raw - the pasted text.
     * @param {string} pool - the pool name, used as the ref stem.
     * @returns {Array<{ref: string, name: string, value: string}>} the records.
     */
    function parseKeyBlock(raw, pool) {
      const rows = [];
      for (const line of String(raw ?? '').split('\n')) {
        const trimmed = line.trim();
        if (trimmed === '' || trimmed.startsWith('#')) continue;
        let name = '';
        let value = trimmed;
        const eq = trimmed.indexOf('=');
        const comma = trimmed.indexOf(',');
        // A bare credential can contain trailing '=' padding.
        const split = comma > 0 ? comma : eq > 0 && trimmed.slice(eq + 1).trim() !== '' ? eq : -1;
        if (split > 0) {
          name = trimmed.slice(0, split).trim();
          value = trimmed.slice(split + 1).trim();
        }
        if (value === '') continue;
        rows.push({
          name,
          value,
          ref: `DSH_MK_${String(pool).toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${rows.length + 1}`,
        });
      }
      return rows;
    }

    // ------------------------------------------------------------- data layer
    //
    // A tiny external store: the chip and the panel are separate slot occupants
    // and must not each own a copy of the host snapshot. Polling pauses while
    // the page is hidden, and the SSE route is used when it is available so the
    // chip updates the moment a key is switched.

    function createStore() {
      let snapshot = null;
      let error = '';
      let version = 0;
      // A pool the user explicitly asked to look at, overriding model-derived
      // focus until the conversation changes.
      let focus = '';
      const listeners = new Set();
      const notify = () => {
        version += 1;
        for (const listener of listeners) {
          try {
            listener();
          } catch {
            // one bad subscriber must not stop the others
          }
        }
      };
      return {
        getSnapshot: () => snapshot,
        getError: () => error,
        getVersion: () => version,
        getFocus: () => focus,
        setFocus(next) {
          if (focus === next) return;
          focus = next;
          notify();
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        set(next) {
          snapshot = next;
          error = '';
          notify();
        },
        fail(message) {
          error = message;
          notify();
        },
      };
    }

    async function readResponse(response) {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(body?.error?.message ?? `${response.status} ${response.statusText}`);
        error.status = response.status;
        error.code = body?.error?.code;
        throw error;
      }
      return body;
    }

    function errorText(error, t) {
      if ((error?.status === 404 || error?.status === 405) && (!error.code || error.code === 'method')) return t('bridgeMissing');
      if (error?.status === 409) return t('conflict');
      return error instanceof Error ? error.message : String(error);
    }

    async function fetchStatus() {
      const response = await fetch(`${BASE}/status`, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      return readResponse(response);
    }

    async function fetchState(sessionId = '') {
      const response = await fetch(`${BASE}/state${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      return readResponse(response);
    }

    function startPolling(store) {
      let timer;
      let stopped = false;
      let source;
      const tick = async () => {
        if (stopped) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        try {
          store.set(await fetchStatus());
        } catch (error) {
          store.fail(error instanceof Error ? error.message : String(error));
        }
      };
      const schedule = () => {
        if (stopped) return;
        clearInterval(timer);
        timer = setInterval(tick, 4000);
      };
      // Prefer the push channel; fall back to polling when it is unavailable or
      // the browser refuses EventSource.
      if (typeof EventSource === 'function') {
        try {
          source = new EventSource(`${BASE}/events`);
          source.addEventListener('status', (event) => {
            try {
              store.set(JSON.parse(event.data));
            } catch {
              // a malformed frame is ignored; polling will correct it
            }
          });
          // EventSource retries on its own; the interval below is the safety net
          // for a server that closes the stream and never lets it reconnect.
          source.onerror = () => {};
        } catch {
          source = undefined;
        }
      }
      schedule();
      void tick();
      const onVisibility = () => {
        if (!document.hidden) void tick();
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        stopped = true;
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisibility);
        source?.close?.();
      };
    }

    // ---------------------------------------------------------------- helpers
    function formatDuration(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return '0s';
      if (ms < 1000) return `${Math.round(ms)}ms`;
      const seconds = ms / 1000;
      if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
      return `${Math.floor(seconds / 60)}m${Math.round(seconds % 60)}s`;
    }

    function formatCooldown(ms, t) {
      return `${Math.ceil(Math.max(0, ms) / 60000)} ${t('minuteUnit')}`;
    }

    function formatTestTime(ts) {
      if (!Number.isFinite(ts) || ts <= 0) return '—';
      const date = new Date(ts);
      if (!Number.isFinite(date.getTime())) return '—';
      const pad = value => String(value).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }

    function relativeTime(ts, t) {
      if (!Number.isFinite(ts) || ts <= 0) return t('never');
      const delta = Date.now() - ts;
      if (delta < 60000) return `${Math.max(1, Math.round(delta / 1000))}s`;
      if (delta < 3600000) return `${Math.round(delta / 60000)}m`;
      return `${Math.round(delta / 3600000)}h`;
    }

    /** The label a key row shows: its name, else its suffix, else its ref. */
    function keyLabel(key) {
      if (key.name) return key.name;
      if (key.tail && key.tail !== '***') return `••••${key.tail}`;
      return key.ref;
    }

    function backendLabel(kind, t) {
      return kind === 'credentials' ? t('storageHost') : kind === 'sealed-file' ? t('storageSealed') : '—';
    }

    function outcomeLabel(outcome, t) {
      const keys = { ok: 'outcomeOk', quota: 'outcomeQuota', auth: 'outcomeAuth', unreachable: 'outcomeUnreachable', error: 'outcomeError', 'rate-limit': 'outcomeRateLimit' };
      return keys[outcome] ? t(keys[outcome]) : t('failed');
    }

    // ------------------------------------------------------- model focus
    //
    // One conversation runs on one model, and one model belongs to one provider
    // route — which is exactly what a pool is bound to. The status surface
    // therefore shows *that* pool instead of every pool on the machine.

    /**
     * The provider/model one conversation is using, from the client's own
     * model-selection surface.
     *
     * Two documented sources, both optional lookups: the session's durable
     * `modelSelection` projection (the composer's picker reads the same one) and
     * the `modelDirectories` service built over it. Either can be missing — an
     * older host, an addressed subagent session, a session nothing has selected
     * for yet — so every step is guarded and the caller falls back to the
     * host's own last-request record.
     *
     * @param {object} ctx - the client plugin context.
     * @param {string} sessionId - the current session, `''` when unknown.
     * @returns {{provider: string, model: string}|null} the selection, if any.
     */
    function currentModelFor(ctx, sessionId) {
      const read = (fn) => {
        try {
          return fn();
        } catch {
          return undefined;
        }
      };
      const pick = (value) => {
        const selection = value?.next ?? value?.current ?? null;
        if (selection && typeof selection.provider === 'string' && selection.provider !== '') {
          return { provider: selection.provider, model: typeof selection.model === 'string' ? selection.model : '' };
        }
        return null;
      };
      if (!sessionId) return null;
      const projection = read(() => {
        const sessions = typeof ctx?.get === 'function' ? ctx.get('sessions') : null;
        const binding = sessions?.binding?.(sessionId);
        return binding?.session?.projections?.faceOf?.('modelSelection')?.getSnapshot?.();
      });
      const fromProjection = pick(projection);
      if (fromProjection) return fromProjection;
      return pick(read(() => {
        const directory = typeof ctx?.get === 'function' ? ctx.get('modelDirectories')?.directoryFor?.(sessionId) : null;
        return directory?.getSnapshot?.() ?? directory?.store?.getSnapshot?.();
      }));
    }

    /**
     * The one pool a conversation's model belongs to.
     *
     * Resolution order: the selected model's provider, the route the
     * conversation last called, an explicit choice the user made in this panel,
     * a pool already serving this conversation, then a lone pool. Nothing is
     * guessed beyond that: with several pools and no evidence, the caller lists
     * pool names rather than pretending to know.
     *
     * @param {Array<object>} pools - the pool rows to choose from.
     * @param {object} [options] - `manual`, `model`, `sessionModel`, `sessionId`.
     * @returns {{pool: object|null, source: string}} the decision and its reason.
     */
    function focusPoolOf(pools, options = {}) {
      const list = Array.isArray(pools) ? pools : [];
      if (list.length === 0) return { pool: null, source: 'empty' };
      const { manual = '', model = null, sessionModel = null, sessionId = '' } = options;
      // The model the conversation runs on outranks everything else: the panel
      // reports on that pool, and a manual choice only fills an unknown model.
      for (const hint of [model?.provider, sessionModel?.provider]) {
        if (typeof hint !== 'string' || hint === '') continue;
        const match = list.find((pool) => pool.provider === hint);
        if (match) return { pool: match, source: 'model' };
      }
      if (manual !== '') {
        const chosen = list.find((pool) => pool.id === manual);
        if (chosen) return { pool: chosen, source: 'manual' };
      }
      if (sessionId !== '') {
        const serving = list.find((pool) => (pool.keys ?? []).some((key) => key.selected || (key.inFlight ?? 0) > 0));
        if (serving) return { pool: serving, source: 'session' };
      }
      const inUse = list.find((pool) => pool.inUseRef);
      if (inUse && list.length === 1) return { pool: inUse, source: 'in-use' };
      if (list.length === 1) return { pool: list[0], source: 'single' };
      return { pool: null, source: 'unknown' };
    }

    // ------------------------------------------------------------ status chip

    function StatusChip(props) {
      const { store, ctx } = props;
      const t = translator(ctx, en);
      const [open, setOpen] = React.useState(false);
      const [anchor, setAnchor] = React.useState(null);
      const snapshot = useSnapshot(store);
      React.useEffect(() => {
        // Escape closes the popover and hands focus back to the chip that
        // opened it; the listener exists only while it is open.
        if (!open) return undefined;
        const onKey = (event) => {
          if (event.key === 'Escape') {
            setOpen(false);
            anchor?.focus();
          }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [open, anchor]);

      // The chip answers for one conversation: the pool its model belongs to,
      // not every pool configured on the machine. The same rule the popover
      // uses decides which one that is.
      const sessionSource = (typeof ctx.get === 'function' ? ctx.get('uiSession') : ctx.uiSession)?.current;
      const sessionId = sessionSource?.getSnapshot?.()?.key ?? '';
      const focus = focusPoolOf(snapshot?.pools ?? [], {
        manual: store.getFocus?.() ?? '',
        model: currentModelFor(ctx, sessionId),
        sessionId,
      });
      const pool = focus.pool;

      const active = pool
        ? pool.enabled !== false && (pool.available ?? 0) > 0 && store.getError() === ''
        : snapshot?.active === true && store.getError() === '';
      const usable = pool ? (pool.enabled === false ? 0 : pool.available ?? 0) : snapshot?.usable ?? 0;
      const total = pool ? pool.total ?? 0 : (snapshot?.pools ?? []).reduce((sum, row) => sum + (row.total ?? 0), 0);
      const running = pool ? pool.enabled !== false : (snapshot?.running ?? snapshot?.configured ?? snapshot?.active) === true;
      const title = snapshot === null
        ? t('chipLabel')
        : `${t('chipLabel')}${pool ? ` · ${pool.id}` : ''}: ${store.getError() ? t('unavailable') : running ? usable > 0 ? t('running') : t('noEligible') : t('idle')} — ${usable}/${total} ${t('usable')}`;
      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'dsh-mk-chip',
          title,
          'aria-label': title,
          'aria-expanded': open,
           onClick: (event) => { setAnchor(event.currentTarget); setOpen((value) => !value); },
        },
          h('span', { className: 'dsh-mk-dot', 'data-on': active ? 'true' : 'false' }),
          h('span', null, t('chipLabel')),
          h('span', { className: 'dsh-mk-mono' }, `${usable}/${total}`)),
         open ? h(StatusPopover, { store, ctx, snapshot, anchor, onClose: () => { setOpen(false); anchor?.focus(); } }) : null);
    }

    /**
       * The chip's popover: status with an explicit manual retest action.
     *
     * Deliberately not the settings panel. The chip lives in the session header,
     * so clicking it during work should answer "is this thing healthy right
     * now?" without taking the window over — the full configuration lives one
     * click away in Settings, and a button here goes there.
     *
     * The layer underneath is click-through and adds no scrim: the panel stays
     * legible and the rest of the window stays usable while it is open.
     */
    function StatusPopover(props) {
       const { store, ctx, snapshot, anchor, onClose } = props;
      const t = translator(ctx, en);
      const [state, setState] = React.useState(null);
      const [layer, setLayer] = React.useState(null);
      const [position, setPosition] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState('');
      const testController = React.useRef(null);
      React.useEffect(() => () => testController.current?.abort(), []);
       // Dynamic host contexts reject undeclared direct service reads before
       // optional chaining can help. get() is the documented optional lookup;
       // older plain contexts can still expose the source directly.
       const sessionSource = (typeof ctx.get === 'function' ? ctx.get('uiSession') : ctx.uiSession)?.current;
       const currentSession = () => sessionSource?.getSnapshot?.()?.key ?? '';
      const [sessionId, setSessionId] = React.useState(currentSession);
       React.useEffect(() => sessionSource?.subscribe?.(() => {
         // A manual pool choice belongs to the conversation it was made in.
         store.setFocus?.('');
         setState(null); setSessionId(currentSession());
       }), [sessionSource]);

      React.useEffect(() => {
        if (!layer || !anchor) return undefined;
        // Native top layer escapes transformed/overflow-hidden host headers,
        // without importing host UI packages or dimming the rest of the app.
        try { layer.showPopover?.(); } catch { /* already open */ }
        const update = () => {
          if (!anchor.isConnected) { onClose(); return; }
          const rect = anchor.getBoundingClientRect();
           const width = Math.min(350, window.innerWidth - 24);
          const top = Math.min(rect.bottom + 8, window.innerHeight - 80);
          setPosition({ left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
            top, width, maxHeight: Math.max(60, window.innerHeight - top - 12) });
        };
        const outside = (event) => {
          if (!layer.contains(event.target) && !anchor.contains(event.target)) onClose();
        };
        update();
        window.addEventListener('resize', update);
        document.addEventListener('scroll', update, true);
        document.addEventListener('pointerdown', outside);
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
        observer?.observe(anchor);
        const mutations = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
        // Sidebar/layout changes can move a same-size button without firing a
        // ResizeObserver. Watch only its ancestor attributes, not page content.
        for (let node = anchor; node && node !== document.body; node = node.parentElement) {
          mutations?.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
        }
        return () => {
          window.removeEventListener('resize', update);
          document.removeEventListener('scroll', update, true);
          document.removeEventListener('pointerdown', outside);
          observer?.disconnect();
          mutations?.disconnect();
          try { layer.hidePopover?.(); } catch { /* detached */ }
        };
      }, [layer, anchor]);

      React.useEffect(() => {
        let alive = true;
        let loading = false;
        const load = async () => {
          if (loading) return;
          loading = true;
          try {
            const next = await fetchState(sessionId);
            if (alive) setState(next);
          } catch {
            // The badge snapshot alone is enough to render this popover; a
            // failed detail fetch only costs the per-key rows.
          } finally { loading = false; }
        };
        void load();
        const unsubscribe = store.subscribe(load);
        const timer = setInterval(load, 2000);
        return () => {
          alive = false;
          clearInterval(timer);
          unsubscribe();
        };
       }, [sessionId]);

      const testAgain = async () => {
        if (testController.current) return;
        const controller = new AbortController(); testController.current = controller;
        setBusy(true); setError('');
        try {
          const response = await fetch(`${BASE}/poll`, { method: 'POST', credentials: 'same-origin',
            signal: controller.signal,
            headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify({ pool: focus.pool ? focus.pool.id : '*' }) });
          if (!response.ok) await readResponse(response);
          if (!response.body) throw new Error(t('unavailable'));
          const reader = response.body.getReader();
          const decoder = new TextDecoder(); let buffer = '';
          for (;;) {
            const next = await reader.read(); if (next.done) break;
            buffer += decoder.decode(next.value, { stream: true });
            let split;
            while ((split = buffer.indexOf('\n\n')) >= 0) {
              const frame = parseFrame(buffer.slice(0, split)); buffer = buffer.slice(split + 2);
              if (frame?.event === 'error') throw new Error(frame.data?.message ?? t('failed'));
            }
          }
          const next = await fetchState(sessionId);
          if (!controller.signal.aborted && currentSession() === sessionId) setState(next);
          store.set(await fetchStatus());
        } catch (failure) { if (!controller.signal.aborted) { controller.abort(); setError(errorText(failure, t)); } }
        finally { testController.current = null; setBusy(false); }
      };

      const allPools = state?.pools ?? [];
      // Only the pool this conversation's model belongs to is shown here; with
      // several pools and no evidence, the chooser below lists names instead of
      // every key on the machine.
      const selection = currentModelFor(ctx, sessionId);
      const focus = focusPoolOf(allPools, {
        manual: store.getFocus?.() ?? '',
        model: selection,
        sessionModel: state?.sessionModel ?? null,
        sessionId,
      });
      const pools = focus.pool ? [focus.pool] : allPools;
      const report = state?.poll ?? null;
      const counts = ['usable', 'cooling', 'exhausted', 'unreachable', 'disabled'].map((bucket) => [bucket,
        state ? pools.reduce((sum, pool) => sum + pool.keys.filter((key) => (pool.enabled ? key.bucket : 'disabled') === bucket).length, 0) : snapshot?.[bucket] ?? 0]);

      const poolRow = (pool) => h('div', { key: pool.id, className: 'dsh-mk-pop-body' },
        h('div', { className: 'dsh-mk-pop-row dsh-mk-pop-pool' },
          h('span', { className: 'dsh-mk-dot', 'data-on': pool.enabled && pool.available > 0 ? 'true' : 'false' }),
          h('b', { className: 'dsh-mk-grow' }, pool.id),
          h('span', { className: 'dsh-mk-pop-model', title: pool.provider },
            selection && selection.provider === pool.provider && selection.model ? selection.model : pool.provider),
          h('span', { className: 'dsh-mk-count' }, `${pool.enabled ? pool.available : 0}/${pool.total}`)),
        [...pool.keys].sort((a, b) => pool.strategy === 'priority' ? a.priority - b.priority : 0).map((key) => h('div', { key: key.ref, className: 'dsh-mk-pop-row', 'data-current': key.selected || key.inFlight > 0 ? 'true' : 'false', 'data-status-ref': key.ref },
          h('span', { className: 'dsh-mk-key-activity', 'data-current': key.selected ? 'true' : 'false', 'data-busy': key.inFlight > 0 ? 'true' : 'false', title: t(key.inFlight > 0 ? 'sendingKey' : key.selected ? 'currentKey' : pool.enabled ? key.bucket : 'disabled'), 'aria-label': t(key.inFlight > 0 ? 'sendingKey' : key.selected ? 'currentKey' : pool.enabled ? key.bucket : 'disabled') },
            h('span', { className: 'dsh-mk-dot', 'data-bucket': pool.enabled ? key.bucket : 'disabled' })),
          h('div', {
            className: 'dsh-mk-pop-key',
            title: key.ref,
          }, h('span', null, key.name || (!key.tail ? key.ref : t('keyValue'))),
            h('small', null,
              key.tail ? `••••${key.tail}` : t('noValue'),
              key.maxConcurrency > 0 ? ` · ${t('inFlightShort')} ${key.inFlightTotal ?? 0}/${key.maxConcurrency}` : '')),
          h('span', { className: 'dsh-mk-count dsh-mk-session-usage', 'data-usage-ref': key.ref,
            title: !sessionId ? t('sessionUnknown') : `${key.sessionUsage?.selections ?? 0} ${t('selections')} · ${key.sessionUsage?.requests ?? 0} ${t('requests')}`,
            'aria-label': !sessionId ? t('sessionUnknown') : `${key.sessionUsage?.selections ?? 0} ${t('selections')} · ${key.sessionUsage?.requests ?? 0} ${t('requests')}` },
            !sessionId ? t('sessionUnknown') : h(React.Fragment, null,
              h('span', { className: 'dsh-mk-usage-col', 'data-usage': 'selections' }, String(key.sessionUsage?.selections ?? 0)),
              h('span', { className: 'dsh-mk-usage-col', 'data-usage': 'requests' }, String(key.sessionUsage?.requests ?? 0)))))));

      const body = allPools.length === 0
        ? h('div', { className: 'dsh-mk-pop-body' },
          h('div', { className: 'dsh-mk-pop-row' }, t('empty')))
        : focus.pool
          ? poolRow(focus.pool)
          : h('div', { className: 'dsh-mk-pop-body' },
            h('div', { className: 'dsh-mk-pop-row dsh-mk-pop-focus' }, t('focusUnknown')),
            allPools.map((pool) => h('div', { key: pool.id, className: 'dsh-mk-pop-row dsh-mk-pop-pool' },
              h('span', { className: 'dsh-mk-dot', 'data-on': pool.enabled && pool.available > 0 ? 'true' : 'false' }),
              h('b', { className: 'dsh-mk-grow' }, pool.id),
              h('span', { className: 'dsh-mk-count' }, `${pool.enabled ? pool.available : 0}/${pool.total}`),
              h('button', {
                type: 'button', className: 'dsh-mk-btn', 'data-action': 'focusPool', 'data-pool': pool.id,
                onClick: () => store.setFocus?.(pool.id),
              }, t('focusShow')))));

       return h('div', { className: 'dsh-mk-pop-layer', popover: 'manual', ref: setLayer },
        h('div', {
          className: 'dsh-mk-pop',
          'data-window-drag-exclude': '',
          style: position ?? { visibility: 'hidden' },
          role: 'dialog',
          'aria-label': t('title'),
          onClick: (event) => event.stopPropagation(),
        },
          h('div', { className: 'dsh-mk-pop-head' },
            h('span', { className: 'dsh-mk-dot', 'data-on': snapshot?.active === true ? 'true' : 'false' }),
              h('b', null, store.getError() ? t('unavailable') : (snapshot?.running ?? snapshot?.configured ?? snapshot?.active) === true ? snapshot?.usable > 0 ? t('running') : t('noEligible') : t('idle')),
              h('button', { type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', onClick: onClose, 'aria-label': t('close') }, '×'),
            ),

          h('div', { className: 'dsh-mk-pop-body' },
            h('div', { className: 'dsh-mk-pop-row dsh-mk-pop-totals' },
              counts.map(([key, value]) => h('span', { key, className: 'dsh-mk-count dsh-mk-legend' },
                h('span', { className: 'dsh-mk-dot', 'data-bucket': key }), h('b', null, value), ` ${t(key)}`)))),
          h('div', { className: 'dsh-mk-pop-session' },
            h('span', null, sessionId ? t('currentConversation') : t('sessionUnknown')),
            // The two counters are columns, not prose: icons name them once in
            // the header, rows carry numbers only.
            h('span', { className: 'dsh-mk-usage-head' },
              h('span', { className: 'dsh-mk-usage-col', title: t('selections'), 'aria-label': t('selections') },
                h('svg', { viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
                  h('path', { d: 'M2 4.5h8M8 2.5l2 2-2 2' }),
                  h('path', { d: 'M12 9.5H4M6 7.5l-2 2 2 2' }))),
              h('span', { className: 'dsh-mk-usage-col', title: t('requests'), 'aria-label': t('requests') },
                h('svg', { viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
                  h('path', { d: 'M8 1.5 3.5 7.5H6.5L6 12.5l4.5-6H7.5l.5-5Z' }))))),

          store.getError() ? h('p', { className: 'dsh-mk-err', role: 'alert' }, t('bridgeMissing')) : state === null ? h('div', { className: 'dsh-mk-pop-body' }, t('loading')) : h('div', { className: 'dsh-mk-pop-pools' }, body),

          error ? h('p', { className: 'dsh-mk-err', role: 'alert' }, error) : null,
          h('div', { className: 'dsh-mk-pop-foot' },
            h('span', { className: 'dsh-mk-grow dsh-mk-pop-test-summary' },
              report ? `${t('reportCompact')} · ${formatDuration(((report.pools ?? []).find((row) => row.pool === focus.pool?.id) ?? report.pools?.[0] ?? report).durationMs)}` : t('reportNoneCompact')),
            h('button', {
              type: 'button', className: 'dsh-mk-btn', 'data-action': 'testAgain',
              disabled: busy || !focus.pool || !focus.pool.enabled || !focus.pool.keys.some((key) => key.enabled),
              title: t('testCost'), onClick: testAgain,
            }, busy ? t('testing') : t('testAgain')),
            h('button', {
              type: 'button',
              className: 'dsh-mk-btn',
              onClick: () => {
                // Leave the popover and open the one page that can edit things.
                try {
                  const nav = typeof ctx.get === 'function' ? ctx.get('settingsNavigation') : undefined;
                  if (typeof nav?.open === 'function') {
                    onClose();
                    nav.open({ section: NS });
                    return;
                  }
                  // Fallback for hosts before `settingsNavigation` was provided:
                  // SlotCore lifts `store` out of options into StoredEntry.
                  const shell = ctx.slots?.entries?.('sidebar.settings')?.find((entry) => entry.store)?.store.create();
                  if (!shell?.actions?.openSection) throw new Error(t('unavailable'));
                  onClose();
                  shell.actions.openSection(NS);
                } catch (failure) { setError(errorText(failure, t)); }
              },
            }, t('openSettings')))));
    }

    /** `useSyncExternalStore` with a fallback for older React builds. */
    function useSnapshot(store) {
      if (typeof React.useSyncExternalStore === 'function') {
        const getVersion = store.getVersion ?? store.getSnapshot;
        React.useSyncExternalStore(store.subscribe, getVersion, getVersion);
        return store.getSnapshot();
      }
      const [value, setValue] = React.useState(store.getSnapshot());
      const [, setVersion] = React.useState(0);
      React.useEffect(() => store.subscribe(() => {
        setValue(store.getSnapshot());
        setVersion((version) => version + 1);
      }), [store]);
      return value;
    }

    // ------------------------------------------------------------------ panel

    function Panel(props) {
      const { store, ctx, onClose, embedded, hideTitle } = props;
      const t = translator(ctx, en);
      const status = useSnapshot(store);
      const [state, setState] = React.useState(null);
      const [error, setError] = React.useState('');
      const [busy, setBusy] = React.useState('');
      const [revealed, setRevealed] = React.useState({});
      const [poll, setPoll] = React.useState(null);
      const [loadError, setLoadError] = React.useState('');
      const [testResults, setTestResults] = React.useState({});
      const [tab, setTab] = React.useState('keys');
      // The pool list is a picker, not a long page: one pool is open at a time
      // and its status and settings are what the page shows. Choosing a pool is
      // one click at the top, so a pool created last is as reachable as the
      // first one.
      const [selected, setSelected] = React.useState('');
      // "Add a pool" lives next to the picker and opens its form in place.
      const [creating, setCreating] = React.useState(false);

      const refresh = React.useCallback(async () => {
        try {
          setState(await fetchState());
          setLoadError('');
        } catch (failure) {
          setLoadError(errorText(failure, t));
        }
      }, []);

      React.useEffect(() => {
        void refresh();
        const timer = setInterval(refresh, 5000);
        return () => clearInterval(timer);
      }, [refresh]);

      const runPoll = async (poolId = '*') => {
        // A whole-pool test is a page-level job and shows its report tab; a
        // single pool's test answers one card and stays where the user is.
        if (poolId === '*') setTab('report');
        setBusy(poolId === '*' ? 'poll' : `poll:${poolId}`);
        setError('');
        setPoll(null);
        try {
          // The route streams Server-Sent Events; read it incrementally so the
          // user sees progress rather than one blocking wait.
          const response = await fetch(`${BASE}/poll`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
            credentials: 'same-origin',
            body: JSON.stringify({ pool: poolId }),
          });
           if (!response.ok) await readResponse(response);
           if (!response.body) throw new Error(t('unavailable'));
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          const frames = [];
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let index;
            while ((index = buffer.indexOf('\n\n')) >= 0) {
              const raw = buffer.slice(0, index);
              buffer = buffer.slice(index + 2);
              const event = parseFrame(raw);
              if (!event) continue;
              frames.push(event);
              if (event.event === 'done') {
                setPoll(event.data);
              } else if (event.event === 'summary') {
                setPoll((current) => ({ ...(current ?? {}), pools: [event.data] }));
              } else if (event.event === 'error') {
                setError(event.data?.message ?? t('failed'));
              }
            }
          }
          if (frames.length === 0) setError(t('unavailable'));
        } catch (failure) {
          setError(errorText(failure, t));
        } finally {
          // A pool run answers for every enabled key it probed and records each
          // result into the persisted state, so the per-key test results this
          // panel cached are stale by construction. Dropping them here means one
          // key's old failure can never outlive the run that re-tested it. Keys
          // the run skipped (paused ones) keep their own message.
          const tested = (poolId === '*' ? pools : pools.filter((row) => row.id === poolId))
            .flatMap((row) => (row.keys ?? []).filter((key) => key.enabled !== false));
          const refs = new Set(tested.map((key) => key.ref));
          setTestResults((current) => Object.fromEntries(
            Object.entries(current).filter(([ref]) => !refs.has(ref)),
          ));
          setBusy('');
          await refresh();
        }
      };

      const testOne = async (poolId, ref) => {
        setBusy(`${poolId}:${ref}`);
        try {
          const response = await fetch(`${BASE}/test`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ pool: poolId, ref }),
          });
            const body = await readResponse(response);
            setTestResults((current) => ({ ...current, [ref]: body }));
            setError('');
         } catch (failure) {
           setTestResults((current) => ({ ...current, [ref]: { outcome: 'error', message: errorText(failure, t) } }));
        } finally {
          setBusy('');
          await refresh();
        }
      };

      const reveal = async (ref) => {
        if (revealed[ref]) {
          setRevealed((current) => ({ ...current, [ref]: undefined }));
          return;
        }
        if (!window.confirm(t('revealConfirm'))) return;
        setBusy(`reveal:${ref}`);
        try {
          const response = await fetch(`${BASE}/keys/reveal`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ ref }),
          });
           const body = await readResponse(response);
           setRevealed((current) => ({ ...current, [ref]: { value: body.value, expiresAt: Date.now() + 30000 } }));
        } catch (failure) {
          setError(errorText(failure, t));
        } finally {
          setBusy('');
        }
      };

      // Clear plaintext automatically, and whenever the security gate closes.
      React.useEffect(() => {
        if (!revealed || Object.keys(revealed).every((ref) => !revealed[ref])) return undefined;
        if (!state?.revealEnabled || tab !== 'keys') { setRevealed({}); return undefined; }
        const nextExpiry = Math.min(...Object.values(revealed).filter(Boolean).map((item) => item.expiresAt));
        const timer = setTimeout(() => setRevealed((current) => Object.fromEntries(
          Object.entries(current).filter(([, item]) => item && item.expiresAt > Date.now()),
        )), Math.max(0, nextExpiry - Date.now()));
        return () => clearTimeout(timer);
      }, [revealed, state?.revealEnabled, tab]);

      /**
       * Switch one key on or off, or assert its status.
       *
       * Both go through one route because they are two facets of the same
       * question the user is answering: is this key in play, and is it believed
       * to work? `enabled` is configuration; `state` is a runtime assertion that
        * survives automatic successes until cleared or its manual time bound expires.
       */
      const changeKey = async (poolId, ref, change) => {
        setBusy(`state:${ref}`);
        try {
          const response = await fetch(`${BASE}/keys/state`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ pool: poolId, ref, ...change, revision: state?.revision }),
          });
           await readResponse(response);
          setError('');
        } catch (failure) {
          setError(errorText(failure, t));
        } finally {
          setBusy('');
          await refresh();
        }
      };

      const pools = state?.pools ?? [];
      const report = poll ?? state?.poll ?? null;
      // Exactly one pool is on the page at a time — the one the picker names.
      const currentPool = pools.find((pool) => pool.id === selected) ?? pools[0] ?? null;
      const poolReport = currentPool ? (report?.pools ?? []).find((row) => row.pool === currentPool.id) ?? null : null;

      const mutate = async (ops, revision = state?.revision) => readResponse(await fetch(`${BASE}/config`, {
        method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ops, revision }),
      }));

      const updatePool = async (pool, change) => {
        setBusy('pool');
        try {
          if (change.remove && !window.confirm(t('confirmPool'))) return;
          const ops = change.remove ? [{ op: 'unset', path: ['pools', pool.id] }]
            : Object.entries(change).map(([field, value]) => ({ op: 'set', path: ['pools', pool.id, field], value }));
          setState(await mutate(ops));
          // A deleted pool leaves the picker on the next one.
          if (change.remove) setSelected('');
          setError('');
        } catch (failure) { setError(errorText(failure, t)); }
        finally { setBusy(''); await refresh(); }
      };

      /**
       * Save one pool's rotation overrides.
       *
       * A field set to `undefined` goes back to the global policy, which is an
       * `unset` of that field rather than a copy of the current global value —
       * otherwise a later change to the global policy would never reach this
       * pool again.
       */
      const savePoolRetry = async (pool, changes) => {
        setBusy(`retry:${pool.id}`);
        try {
          const ops = Object.entries(changes).map(([field, value]) => (value === undefined
            ? { op: 'unset', path: ['pools', pool.id, 'retry', field] }
            : { op: 'set', path: ['pools', pool.id, 'retry', field], value }));
          setState(await mutate(ops));
          setError('');
          return true;
        } catch (failure) { setError(errorText(failure, t)); return false; }
        finally { setBusy(''); await refresh(); }
      };

      /** Save one pool's concurrent-dispatch policy as a whole object. */
      const savePoolParallel = async (pool, next) => {
        setBusy(`parallel:${pool.id}`);
        try {
          setState(await mutate([{ op: 'set', path: ['pools', pool.id, 'parallel'], value: next }]));
          setError('');
          return true;
        } catch (failure) { setError(errorText(failure, t)); return false; }
        finally { setBusy(''); await refresh(); }
      };

      const importKeys = async (pool, parsed) => {        setBusy('add-keys');
        try {
          const current = await fetchState();
          const live = current.pools.find((row) => row.id === pool.id);
          if (!live) throw new Error(t('conflict'));
          if (!parsed.length) throw new Error(t('needKeys'));
          if (live.keys.length + parsed.length > current.maxKeysPerPool) throw new Error(t('maxKeys'));
          const rows = parsed.map((item) => ({ ...item, ref: `${item.ref}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}` }));
          for (const item of rows) await readResponse(await fetch(`${BASE}/keys`, {
            method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ref: item.ref, value: item.value }),
          }));
          const entries = live.keys.map(({ ref, name, priority, enabled, maxConcurrency, parallel }) => ({
            ref, name, priority, enabled, maxConcurrency, parallel,
          }));
          const lastPriority = Math.max(0, ...entries.map((entry) => entry.priority));
          entries.push(...rows.map(({ ref, name }, index) => ({
            ref, name, priority: lastPriority + (index + 1) * 10, enabled: true, maxConcurrency: 0, parallel: true,
          })));
          setState(await mutate([{ op: 'set', path: ['pools', pool.id, 'entries'], value: entries }], current.revision));
          setError('');
          return true;
        } catch (failure) { setError(errorText(failure, t)); return false; }
        finally { setBusy(''); await refresh(); }
      };

      const reorderKeys = async (pool, source, target) => {
        if (busy || source === target) return;
        const ordered = [...pool.keys].sort((a, b) => pool.strategy === 'priority' ? a.priority - b.priority : 0);
        const from = ordered.findIndex((key) => key.ref === source);
        const to = ordered.findIndex((key) => key.ref === target);
        if (from < 0 || to < 0) return;
        ordered.splice(to, 0, ordered.splice(from, 1)[0]);
        const entries = ordered.map(({ ref, name, enabled, maxConcurrency, parallel }, index) => ({
          ref, name, enabled, maxConcurrency, parallel, priority: (index + 1) * 10,
        }));
        setBusy('reorder');
        try {
          setState(await mutate([{ op: 'set', path: ['pools', pool.id, 'entries'], value: entries }]));
          setError('');
        } catch (failure) { setError(errorText(failure, t)); }
        finally { setBusy(''); await refresh(); }
      };

      /** Build the ops list that adds one pool, and a key inside it. */
      const addPool = async (draft) => {
        setBusy('add-pool');
        try {
          const before = await fetchState();
          if (before.pools.some((pool) => pool.id === draft.id || pool.provider === draft.provider)) throw new Error(t('poolExists'));
          if (draft.keys.length > before.maxKeysPerPool) throw new Error(t('maxKeys'));
          draft.keys = draft.keys.map((item) => ({ ...item, ref: `${item.ref}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}` }));
          // The credentials seam is written separately from the configuration:
          // the config carries the ref, the value goes to the credential store.
          if (draft.keys.length > 0) {
            for (const item of draft.keys) {
              const response = await fetch(`${BASE}/keys`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ ref: item.ref, value: item.value }),
              });
               await readResponse(response);
            }
          }
          const current = before;
          const newPool = {
            enabled: true,
            provider: draft.provider,
            strategy: 'priority',
            entries: draft.keys.map((item, index) => ({
              ref: item.ref,
              name: item.name,
              priority: 10 + index * 10,
              enabled: true,
              maxConcurrency: 0,
              parallel: true,
            })),
          };
          const response = await fetch(`${BASE}/config`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
               ops: [{ op: 'set', path: ['pools', draft.id], value: newPool }],
              revision: current.revision,
            }),
          });
            await readResponse(response);
          setError('');
          // Creating a pool is its own page: on save, land on the new pool.
          setCreating(false);
          setSelected(draft.id);
          return true;
        } catch (failure) {
          setError(errorText(failure, t));
          return false;
        } finally {
          setBusy('');
          await refresh();
        }
      };

      /**
       * Save one key's editable fields.
       *
       * Two writes, because they live in different places: the name and
       * priority are configuration (settings.mutate, revision-fenced), while a
       * replacement value goes to the credentials seam. The value is only sent
       * when the user typed one, so saving a rename can never blank a key.
       */
      const editKey = async (pool, item, next) => {
        setBusy(`save:${item.ref}`);
        try {
          const current = await fetchState();
          const live = current.pools.find((row) => row.id === pool.id);
          const liveIndex = live?.keys.findIndex((key) => key.ref === item.ref) ?? -1;
          if (liveIndex < 0) throw new Error(t('conflict'));
          if (!Number.isFinite(next.priority) || next.priority < 0) throw new Error(t('priorityHint'));
          if (!Number.isInteger(next.maxConcurrency) || next.maxConcurrency < 0) throw new Error(t('maxConcurrencyHint'));
          if (next.value !== undefined) {
            const stored = await fetch(`${BASE}/keys`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ ref: item.ref, value: next.value }),
            });
             await readResponse(stored);
          }
          const index = liveIndex;
          const response = await fetch(`${BASE}/config`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
              ops: [
                { op: 'set', path: ['pools', pool.id, 'entries', index, 'name'], value: next.name },
                { op: 'set', path: ['pools', pool.id, 'entries', index, 'priority'], value: next.priority },
                { op: 'set', path: ['pools', pool.id, 'entries', index, 'maxConcurrency'], value: next.maxConcurrency },
                { op: 'set', path: ['pools', pool.id, 'entries', index, 'parallel'], value: next.parallel === true },
              ],
               revision: current.revision,
             }),
           });
            await readResponse(response);
          setTestResults((results) => ({ ...results, [item.ref]: undefined }));
           setError('');
           return true;
        } catch (failure) {
          setError(errorText(failure, t));
          return false;
        } finally {
          setBusy('');
          await refresh();
        }
      };

      /** Remove one key: its row from the configuration, and its stored value. */
      const removeKey = async (poolId, ref) => {
        if (!window.confirm(t('confirmRemove'))) return;
        setBusy(`save:${ref}`);
        try {
          const snapshot = await fetchState();
          const pool = snapshot.pools.find((candidate) => candidate.id === poolId);
          if (!pool) throw new Error(`no pool ${poolId}`);
          const entries = pool.keys.filter((key) => key.ref !== ref)
            .map(({ ref, name, priority, enabled, maxConcurrency, parallel }) => ({
              ref, name, priority, enabled, maxConcurrency, parallel,
            }));
          // Commit removal before deleting a secret: a revision conflict must
          // never leave a configured row pointing at a deleted credential.
          await mutate([{ op: 'set', path: ['pools', poolId, 'entries'], value: entries }], snapshot.revision);
          setRevealed((current) => ({ ...current, [ref]: undefined }));
          const shared = snapshot.pools.some((row) => row.id !== poolId && row.keys.some((key) => key.ref === ref));
          if (!shared) {
          const removed = await fetch(`${BASE}/keys`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ ref }),
          });
           await readResponse(removed);
          }
          setError('');
        } catch (failure) {
          setError(errorText(failure, t));
        } finally {
          setBusy('');
          await refresh();
        }
      };

      /** Save the rotation policy. */
      const savePolicy = async (draft) => {
        setBusy('policy');
        try {
          const response = await fetch(`${BASE}/config`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
              ops: Object.entries(draft).map(([field, value]) => ({ op: 'set', path: ['retry', field], value })),
              revision: state?.revision,
            }),
          });
           await readResponse(response);
          setError('');
        } catch (failure) {
          setError(errorText(failure, t));
        } finally {
          setBusy('');
          await refresh();
        }
      };

      /** Save the fallback route. */
      const saveFallback = async (next) => {
        setBusy('fallback');
        try {
          const response = await fetch(`${BASE}/config`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
              ops: [
                { op: 'set', path: ['fallbackModel', 'enabled'], value: next.enabled },
                { op: 'set', path: ['fallbackModel', 'provider'], value: next.provider },
                { op: 'set', path: ['fallbackModel', 'model'], value: next.model },
              ],
              revision: state?.revision,
            }),
          });
           await readResponse(response);
          setError('');
        } catch (failure) {
          setError(errorText(failure, t));
        } finally {
          setBusy('');
          await refresh();
        }
      };

      // Scope first — which pool — then the page for that scope. "All pools"
      // is a scope too: its key page shows every pool, its settings page is the
      // global policy.
      const scopeId = creating ? '' : selected;
      const scopePool = pools.find((pool) => pool.id === scopeId) ?? null;
      const poolTab = (pool) => h('button', {
        key: pool.id, type: 'button', role: 'tab', className: 'dsh-mk-pool-tab',
        'data-pool-tab': pool.id, 'aria-selected': scopeId === pool.id ? 'true' : 'false',
        title: pool.id + ' · ' + pool.provider,
        onClick: () => { setCreating(false); setSelected(pool.id); },
      },
        h('span', { className: 'dsh-mk-dot', 'data-on': pool.enabled !== false && pool.available > 0 ? 'true' : 'false' }),
        h('b', null, pool.id),
        h('span', { className: 'dsh-mk-count' }, (pool.enabled === false ? 0 : pool.available) + '/' + pool.total));

      const content = h('div', { className: 'dsh-mk-body' },
        h('header', { className: 'dsh-mk-intro', 'data-titled': hideTitle ? 'host' : 'own' },
          hideTitle ? null : h('div', { className: 'dsh-mk-intro-text' }, h('h2', null, t('title')), h('p', null, t('subtitle'))),
          h('div', { className: 'dsh-mk-scopebar' },
            h('div', { className: 'dsh-mk-pool-picker', role: 'tablist', 'aria-label': t('poolPicker') },
              h('button', {
                key: '*', type: 'button', role: 'tab', className: 'dsh-mk-pool-tab', 'data-pool-tab': '*',
                'aria-selected': scopeId === '' ? 'true' : 'false', title: t('allPoolsHint'),
                onClick: () => { setCreating(false); setSelected(''); },
              },
                h('span', { className: 'dsh-mk-dot', 'data-on': pools.some((pool) => pool.enabled !== false && pool.available > 0) ? 'true' : 'false' }),
                h('b', null, t('allPools'))),
              pools.map(poolTab),
              h('span', { className: 'dsh-mk-grow' }),
              h('button', {
                type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', 'data-action': 'newPool',
                'aria-expanded': creating ? 'true' : 'false',
                onClick: () => setCreating((value) => !value),
              }, '+ ' + t('addPool'))),
            h('div', { className: 'dsh-mk-intro-actions' },
              h('span', { className: 'dsh-mk-tag', title: t('backend') }, state ? backendLabel(state.secretBackend, t) : t('loading')),
              h('button', {
                type: 'button', className: 'dsh-mk-btn', disabled: busy !== '' || pools.length === 0,
                title: t('testCost'), onClick: () => runPoll('*'),
              }, busy === 'poll' ? t('polling') : t('pollAll')),
              h('button', { type: 'button', className: 'dsh-mk-btn', onClick: refresh }, t('refresh'))))),

        h('nav', { className: 'dsh-mk-tabs', 'aria-label': t('title') },
          ['keys', 'settings', 'report'].map((id) => h('button', {
            key: id, type: 'button', className: 'dsh-mk-tab', 'data-tab': id,
            'aria-current': !creating && tab === id ? 'page' : undefined,
            onClick: () => { setCreating(false); setTab(id); },
          }, t(id + 'Tab')))),

        error !== '' ? h('p', { className: 'dsh-mk-err', role: 'alert' }, error) : null,
        loadError !== '' ? h('p', { className: 'dsh-mk-err', role: 'alert' }, loadError) : null,
        status && status.lastError ? h('p', { className: 'dsh-mk-warn' }, status.lastError) : null,

        // ---- creating a pool is its own page, never a form over another page
        state ? h(AddPool, {
          providers: state?.providers ?? [],
          t,
          busy,
          onSubmit: addPool,
          open: creating || pools.length === 0,
          onToggle: (open) => setCreating(open),
        }) : null,

        // ---- keys: one pool's keys, or every pool's keys under "All pools"
        h('div', { className: 'dsh-mk-workspace', hidden: creating || tab !== 'keys' },
          state === null
            ? h('div', { className: 'dsh-mk-empty', role: 'status' }, t('loading'))
            : pools.length === 0
              ? h('div', { className: 'dsh-mk-empty' },
                h('span', null, t('empty')),
                h('span', null, t('emptyHint')))
              : (scopePool ? [scopePool] : pools).map((pool) => h(PoolCard, {
                key: pool.id,
                pool,
                state,
                t,
                busy,
                onTest: testOne,
                onTestPool: () => runPoll(pool.id),
                onReveal: reveal,
                onChange: changeKey,
                onRemoveKey: removeKey,
                onSubmit: editKey,
                onUpdatePool: updatePool,
                onImport: importKeys,
                onReorder: reorderKeys,
                report: (report?.pools ?? []).find((row) => row.pool === pool.id) ?? null,
                testResults,
                revealed,
              }))),

        // ---- settings: one pool's own settings, or the global policy
        h('div', { className: 'dsh-mk-workspace', hidden: creating || tab !== 'settings' },
          !state ? null
            : scopePool
              ? h(React.Fragment, null,
                h(PoolPolicy, {
                  t,
                  busy,
                  pool: scopePool,
                  global: state?.retry ?? {},
                  onUpdatePool: updatePool,
                  onSave: (changes) => savePoolRetry(scopePool, changes),
                }),
                h(ParallelSection, {
                  t,
                  busy,
                  pool: scopePool,
                  onSave: (next) => savePoolParallel(scopePool, next),
                }))
              : h(React.Fragment, null,
                h(PolicySection, {
                  t,
                  busy,
                  retry: state?.retry,
                  security: state?.security,
                  onSave: savePolicy,
                }),
                h(FallbackSection, {
                  t,
                  busy,
                  providers: state?.providers ?? [],
                  fallback: state?.fallbackModel,
                  onSave: saveFallback,
                }),
                h(SecuritySection, {
                  t,
                  busy,
                  state,
                  onSave: async (draft) => {
                    setBusy('security');
                    try {
                      const { revealEnabled, timeoutMs, concurrency, intervalMs } = draft;
                      setState(await mutate([
                        { op: 'set', path: ['security', 'revealEnabled'], value: revealEnabled },
                        { op: 'set', path: ['probe', 'timeoutMs'], value: timeoutMs },
                        { op: 'set', path: ['probe', 'concurrency'], value: concurrency },
                        { op: 'set', path: ['probe', 'intervalMs'], value: intervalMs },
                      ]));
                      setError('');
                    } catch (failure) { setError(errorText(failure, t)); }
                    finally { setBusy(''); await refresh(); }
                  },
                }))),

        // ---- poll report
        h('div', { className: 'dsh-mk-card', 'data-section': 'report', hidden: creating || tab !== 'report' },
          h('div', { className: 'dsh-mk-card-head' }, t('report')),
          h('div', { className: 'dsh-mk-card-body' },
            report === null
              ? h('span', { className: 'dsh-mk-hint' }, t('reportNone'))
              : h('div', { className: 'dsh-mk-summary' },
                report.aborted ? h('span', { className: 'dsh-mk-warn' }, t('aborted')) : null,
                (report.pools ?? [report]).filter(Boolean)
                  .filter((summary) => !scopePool || summary.pool === scopePool.id)
                  .map((summary, index) => h('span', { key: index },
                    summary.pool + ': ',
                    h('span', { className: 'dsh-mk-outcome', 'data-outcome': 'ok' }, (summary.usable ?? summary.counts?.ok ?? 0) + ' ' + t('outcomeOk')), ' · ',
                    h('span', { className: 'dsh-mk-outcome', 'data-outcome': 'quota' }, (summary.exhausted ?? 0) + ' ' + t('exhausted')), ' · ',
                    h('span', { className: 'dsh-mk-outcome', 'data-outcome': 'unreachable' }, (summary.unreachable ?? 0) + ' ' + t('unreachable')),
                    ' · ' + t('duration') + ' ' + formatDuration(summary.durationMs),
                    summary.medianLatencyMs ? ' · ' + t('median') + ' ' + formatDuration(summary.medianLatencyMs) : '',
                    h('span', { className: 'dsh-mk-report-time' }, t('testStartedAt') + '：' + formatTestTime(summary.startedAt)
                      + ' · ' + t('testFinishedAt') + '：' + formatTestTime(summary.finishedAt ?? report.at))))),
            ...(report ? report.pools ?? [report] : [])
              .filter((summary) => !scopePool || summary.pool === scopePool.id)
              .flatMap((summary) => (summary.entries ?? []).map((entry) => h('div', {
                key: summary.pool + ':' + entry.ref, className: 'dsh-mk-report-row',
              },
                h('span', null, entry.name || entry.ref),
                h('span', { className: 'dsh-mk-outcome', 'data-outcome': entry.outcome },
                  outcomeLabel(entry.outcome, t) + ' · ' + formatDuration(entry.latencyMs)),
                h('span', { className: 'dsh-mk-report-time' }, t('testedAt') + '：' + formatTestTime(entry.testedAt)),
                entry.message ? h('span', { className: 'dsh-mk-hint' }, entry.message) : null))))),

        h('section', { className: 'dsh-mk-status-guide', 'data-section': 'statusGuide' },
          h('h3', null, t('statusGuide')),
          h('p', { className: 'dsh-mk-hint' }, t('statusHint')),
          h('p', { className: 'dsh-mk-hint' }, t('sessionStatsHint')),
          h('p', { className: 'dsh-mk-hint' }, t('activityHint'))));

      if (embedded) return content;
      return h('div', {
        className: 'dsh-mk-scrim',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('title'),
        onClick: (event) => {
          if (event.target === event.currentTarget) onClose();
        },
      }, h('div', { className: 'dsh-mk-panel', 'data-window-drag-exclude': '' },
        h('div', { className: 'dsh-mk-head' },
          h('h2', null, t('title')),
          h('button', { type: 'button', className: 'dsh-mk-btn', onClick: onClose }, t('close'))),
        content));
    }

    // ------------------------------------------------------------- pool cards

    /**
     * One pool: a header with its health, then one editable card per key.
     *
     * Each key owns its own fields rather than sharing a form, because the
     * common edit is "this one key" — renaming it, pausing it, or replacing a
     * rotated credential — and a shared form would make every edit a
     * rewrite-the-whole-pool operation.
     */
    function PoolCard(props) {
      const { pool, state, t, busy, onTest, onTestPool, onReveal, onChange, onRemoveKey, onSubmit, onUpdatePool, onSaveRetry, onImport, onReorder, testResults, revealed, report } = props;
      const [dragged, setDragged] = React.useState('');
      const [over, setOver] = React.useState('');
      const [grabbed, setGrabbed] = React.useState('');
      const [released, setReleased] = React.useState(false);
      const gesture = React.useRef(null);
      const listRef = React.useRef(null);
      const positions = React.useRef(new Map());
      const dragOrder = React.useRef(null);
      const baseKeys = dragOrder.current && dragged ? dragOrder.current.map((ref) => pool.keys.find((key) => key.ref === ref)).filter(Boolean) : pool.keys;
      const ordered = [...baseKeys].sort((a, b) => !dragged && pool.strategy === 'priority' ? a.priority - b.priority : 0);
      if (dragged && over && dragged !== over) {
        const from = ordered.findIndex((key) => key.ref === dragged);
        const to = ordered.findIndex((key) => key.ref === over);
        if (from >= 0 && to >= 0) ordered.splice(to, 0, ordered.splice(from, 1)[0]);
      }
      const placeDragged = (drag) => {
        const list = listRef.current;
        const node = [...(list?.querySelectorAll('[data-keyref]') ?? [])].find(row => row.dataset.keyref === drag.ref);
        if (!node || !drag.active || drag.released) return;
        const top = list.getBoundingClientRect().top + node.offsetTop;
        // Follow the grabbed point, not the preview slot. Reordering changes
        // offsetTop, so compensate immediately before the browser paints.
        node.getAnimations?.().forEach(animation => animation.cancel());
        node.style.transform = `translateY(${drag.top + drag.lastY - drag.y - top}px)`;
      };
      (React.useLayoutEffect ?? React.useEffect)(() => {
        const list = listRef.current;
        if (!list) return;
        const next = new Map();
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        for (const node of list.querySelectorAll('[data-keyref]')) {
          const top = node.offsetTop;
          next.set(node.dataset.keyref, top);
          const previous = positions.current.get(node.dataset.keyref);
          if (gesture.current?.active && !gesture.current.released && node.dataset.keyref === gesture.current.ref) {
            placeDragged(gesture.current);
            continue;
          }
          if (previous === undefined || previous === top) continue;
          const transform = getComputedStyle(node).transform;
          const visual = previous + (transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42);
          node.getAnimations?.().forEach((animation) => animation.cancel());
          node.style.transform = '';
          if (!reduce) node.animate?.([{ transform: `translateY(${visual - top}px)` }, { transform: 'translateY(0)' }],
            { duration: 240, easing: 'cubic-bezier(.16,1,.3,1)' });
        }
        positions.current = next;
      }, [ordered.map((key) => key.ref).join('|'), dragged]);
      const cancelDrag = () => {
        const drag = gesture.current;
        const list = listRef.current;
        const node = [...(list?.querySelectorAll('[data-keyref]') ?? [])].find(row => row.dataset.keyref === drag?.ref);
        if (node) {
          const transform = getComputedStyle(node).transform;
          node.getAnimations?.().forEach(animation => animation.cancel());
          node.style.transform = '';
          if (transform !== 'none' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            node.animate?.([{transform}, {transform:'translateY(0)'}], {duration:200,easing:'cubic-bezier(.16,1,.3,1)'});
          }
        }
        gesture.current = null;
        dragOrder.current = null;
        setDragged(''); setOver(''); setGrabbed(''); setReleased(false);
        try { if (drag && list?.hasPointerCapture?.(drag.pointerId)) list.releasePointerCapture(drag.pointerId); } catch { /* detached */ }
      };
      React.useEffect(() => {
        const cancel = (event) => { if (event.key === 'Escape') cancelDrag(); };
        document.addEventListener('keydown', cancel);
        window.addEventListener('blur', cancelDrag);
        return () => {
          document.removeEventListener('keydown', cancel); window.removeEventListener('blur', cancelDrag);
          listRef.current?.querySelectorAll('[data-keyref]').forEach(node => node.getAnimations?.().forEach(animation => animation.cancel()));
        };
      }, []);
      const startDrag = (event, ref) => {
        if (busy || gesture.current || event.button !== 0 || event.isPrimary === false) return;
        event.preventDefault(); event.stopPropagation();
        // Pointer capture works in Electron as well as browsers, without relying
        // on native HTML drag/drop or asynchronous React state during release.
        try { event.currentTarget.closest('.dsh-mk-keys')?.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
        const row = event.currentTarget.closest('[data-keyref]');
        gesture.current = { ref, pointerId: event.pointerId, x: event.clientX, y: event.clientY, lastY: event.clientY,
          top: row.getBoundingClientRect().top, active: false, released: false, target: ref };
        dragOrder.current = ordered.map((key) => key.ref);
        setGrabbed(ref); setReleased(false);
      };
      const moveDrag = (event) => {
        const drag = gesture.current;
        if (!drag || drag.released || drag.pointerId !== event.pointerId) return;
        if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
        event.preventDefault();
        drag.active = true;
        drag.lastY = event.clientY;
        setDragged(drag.ref);
        const list = event.currentTarget.closest('[data-pool]')?.querySelector('.dsh-mk-keys');
        if (!list) return;
        // Use the original priority order, not the live preview's moving boxes,
        // to avoid oscillating as a row swaps beneath the pointer.
        const refs = [...pool.keys].sort((a, b) => pool.strategy === 'priority' ? a.priority - b.priority : 0);
        const listTop = list.getBoundingClientRect().top;
        const boxes = [...list.querySelectorAll('[data-keyref]')].map((node) => ({ top: listTop + node.offsetTop, bottom: listTop + node.offsetTop + node.offsetHeight })).sort((a, b) => a.top - b.top);
        const slot = boxes.findIndex((box) => event.clientY < box.bottom);
        drag.target = refs[slot < 0 ? refs.length - 1 : slot]?.ref ?? drag.ref;
        setOver(drag.target);
        placeDragged(drag);
        for (let node = list.parentElement; node; node = node.parentElement) {
          if (node.scrollHeight <= node.clientHeight || !/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
          const box = node.getBoundingClientRect();
          if (event.clientY < box.top + 36) node.scrollTop -= 18;
          else if (event.clientY > box.bottom - 36) node.scrollTop += 18;
          break;
        }
      };
      const endDrag = (event) => {
        const drag = gesture.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        drag.released = true;
        setGrabbed(''); setReleased(true);
        const node = [...(listRef.current?.querySelectorAll('[data-keyref]') ?? [])].find(row => row.dataset.keyref === drag.ref);
        if (node) {
          const transform = getComputedStyle(node).transform;
          node.style.transform = '';
          node.getAnimations?.().forEach(animation => animation.cancel());
          if (transform !== 'none' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
            node.animate?.([{transform}, {transform:'translateY(0)'}], {duration:200,easing:'cubic-bezier(.16,1,.3,1)'});
        }
        if (drag.active && drag.ref !== drag.target) void Promise.resolve(onReorder(pool, drag.ref, drag.target)).finally(cancelDrag);
        else cancelDrag();
      };
      return h('section', { className: 'dsh-mk-card', 'data-pool': pool.id },
        // The pool's own switch and its test come first: on this page they are
        // what a user reaches for before anything else.
        h('div', { className: 'dsh-mk-card-head' },
          h('span', { className: 'dsh-mk-dot', 'data-on': pool.enabled !== false && pool.available > 0 ? 'true' : 'false' }),
          h('b', null, pool.id),
          h('span', { className: 'dsh-mk-tag', title: pool.provider },
            state?.providers?.find((row) => row.id === pool.provider)?.name || pool.provider),
          h('span', { className: 'dsh-mk-grow' }),
          h('label', { className: 'dsh-mk-check dsh-mk-head-switch' },
            h('input', {
              type: 'checkbox', className: 'dsh-mk-switch', 'data-field': 'poolEnabled',
              checked: pool.enabled === true, disabled: busy !== '',
              onChange: (event) => onUpdatePool(pool, { enabled: event.target.checked }),
            }),
            h('span', null, t('enabledPool'))),
          pool.modelBound ? h('span', { className: 'dsh-mk-tag', title: t('modelBoundHint') }, t('modelBoundShort')) : null,
          h('label', { className: 'dsh-mk-probe-picker', title: t('testCost') },
            h('span', null, t('probeModel')),
            h('select', {
              className: 'dsh-mk-input', 'data-field': 'probeModel', value: pool.probeModel || '', disabled: busy !== '',
              onChange: (event) => onUpdatePool(pool, { probeModel: event.target.value }),
            }, h('option', { value: '' }, t('probeModelAuto')),
              pool.probeModel && !(state?.providers?.find((row) => row.id === pool.provider)?.models ?? [])
                .some((row) => row.id === pool.probeModel)
                ? h('option', { value: pool.probeModel }, pool.probeModel) : null,
              (state?.providers?.find((row) => row.id === pool.provider)?.models ?? [])
                .map((row) => h('option', { key: row.id, value: row.id }, row.name || row.id)))),
          h('button', {
            type: 'button', className: 'dsh-mk-btn dsh-mk-btn-primary', 'data-action': 'testPool',
            disabled: busy !== '' || pool.enabled !== true,
            title: t('testCost'),
            onClick: () => onTestPool?.(),
          }, busy === 'poll:' + pool.id ? t('testing') : t('poolTest')),
          h('button', {
            type: 'button', className: 'dsh-mk-btn dsh-mk-btn-danger', disabled: busy !== '',
            onClick: () => onUpdatePool(pool, { remove: true }),
          }, t('removePool'))),

        h('div', { className: 'dsh-mk-summary dsh-mk-pool-facts' },
          ['usable', 'cooling', 'exhausted', 'unreachable'].map((bucket) => h('span', {
            key: bucket, className: 'dsh-mk-stat', 'data-bucket': bucket,
          },
            h('span', { className: 'dsh-mk-dot', 'data-bucket': bucket }),
            h('b', null, bucket === 'usable' ? pool.available : pool[bucket] ?? 0),
            ' ' + t(bucket))),
          report ? h('span', { className: 'dsh-mk-hint dsh-mk-pool-report', 'data-section': 'poolReport' },
            t('reportCompact') + ' · ' + (report.usable ?? 0) + '/' + (report.total ?? pool.total ?? 0) + ' ' + t('outcomeOk')
            + ' · ' + formatDuration(report.durationMs)) : null),

        h('h3', { className: 'dsh-mk-section-title' },
          h('span', null, `${t('keysSection')} · ${ordered.length}`),
          h('span', { className: 'dsh-mk-hint' }, t('orderHint'))),
        h('div', { className: 'dsh-mk-keys', ref: listRef, onPointerMove: moveDrag, onPointerUp: endDrag,
          onPointerCancel: cancelDrag, onLostPointerCapture: () => { if (gesture.current && !gesture.current.released) cancelDrag(); } },
          ordered.map((item, index) => h(KeyCard, {
            key: item.ref,
            pool,
            item,
            t,
            busy,
            index,
            total: ordered.length,
            dropTarget: over === item.ref && dragged !== item.ref,
            dragging: dragged === item.ref && !released,
            grabbed: grabbed === item.ref,
            onPointerDown: (event) => startDrag(event, item.ref),
            onMove: (offset) => onReorder(pool, item.ref, ordered[index + offset]?.ref),
            testResult: testResults?.[item.ref],
            onTest,
            onReveal,
            onChange,
            onRemove: onRemoveKey,
            onSubmit,
            revealed: revealed?.[item.ref],
            revealEnabled: state?.revealEnabled,
            cooldownMinutes: (pool.retry?.quotaCooldownMs ?? state?.retry?.quotaCooldownMs ?? 1800000) / 60000,
            transientMinutes: (pool.retry?.cooldownMs ?? state?.retry?.cooldownMs ?? 60000) / 60000,
            quotaDailyAt: pool.retry?.quotaDailyAt ?? state?.retry?.quotaDailyAt,
            cooldownDailyAt: pool.retry?.cooldownDailyAt ?? state?.retry?.cooldownDailyAt,
          }))),

        h(KeyImport, { pool, t, busy, onImport }));
    }

    /**
     * One pool's own rotation policy.
     *
     * Every knob is an optional value: leave it empty and the pool follows the
     * global policy, set it and the pool's own value wins. There is no separate
     * "this pool" switch to tick — the value itself says which one applies, and
     * the placeholder always spells out the global value it would inherit.
     * Setting a cooldown value also pins its mode, so the pool's rule never
     * depends on which mode the global policy happens to use.
     */
    function PoolPolicy(props) {
      const { t, busy, pool, global, onUpdatePool, onSave } = props;
      const overrides = pool.retryOverrides ?? {};
      const [draft, setDraft] = React.useState(null);
      const owns = (value) => value !== undefined;
      const base = {
        switchEveryCalls: overrides.switchEveryCalls,
        maxSwitchesPerStep: overrides.maxSwitchesPerStep,
        cooldownMaxMs: overrides.cooldownMaxMs,
        requeueAfterCooldown: overrides.requeueAfterCooldown,
        modelBound: overrides.modelBound,
        cooldownMs: overrides.cooldownMs,
        cooldownDailyAt: overrides.cooldownDailyAt,
        quotaCooldownMs: overrides.quotaCooldownMs,
        quotaDailyAt: overrides.quotaDailyAt,
      };
      const current = draft ?? base;
      const set = (field, value) => setDraft({ ...current, [field]: value });
      const scale = (field) => (field.endsWith('Ms') ? 60000 : 1);
      const unitFor = (field) => (field.endsWith('Ms') ? t('minuteUnit')
        : field === 'switchEveryCalls' ? t('unitTimes') : t('unitKeys'));
      // '' = this pool follows the global rule; 'duration' | 'time' = it has
      // its own, and its own value with it.
      const modeOf = (dailyField) => (current[dailyField] === undefined
        ? '' : current[dailyField] === '' ? 'duration' : 'time');
      const globalModeOf = (dailyField) => (global?.[dailyField] ? 'time' : 'duration');
      const globalText = (msField, dailyField) => (globalModeOf(dailyField) === 'time'
        ? global?.[dailyField]
        : (global?.[msField] ?? 0) / 60000 + ' ' + t('minuteUnit'));

      const label = (text, hint) => h('div', { className: 'dsh-mk-policy-label', title: hint || undefined },
        h('span', null, text),
        hint ? h('p', { className: 'dsh-mk-hint' }, hint) : null);

      const numberRow = (field, text, hint) => h('div', {
        key: field, className: 'dsh-mk-policy-row', 'data-retry-field': field,
      },
        label(text, hint),
        h('div', { className: 'dsh-mk-policy-control' },
          h('input', {
            className: 'dsh-mk-input', type: 'number', min: '0', step: scale(field) > 1 ? 'any' : '1',
            'data-field': 'pool_' + field, disabled: busy !== '',
            value: owns(current[field]) ? String(current[field] / scale(field)) : '',
            placeholder: t('inheritGlobal') + '：' + (global?.[field] ?? 0) / scale(field),
            onChange: (event) => set(field, event.target.value === '' ? undefined : Number(event.target.value) * scale(field)),
          }),
          h('span', { className: 'dsh-mk-unit' }, unitFor(field))));

      const timingRow = (group, text, msField, dailyField, hint) => {
        const mode = modeOf(dailyField);
        const shown = mode === '' ? globalModeOf(dailyField) : mode;
        return h('div', {
          key: dailyField, className: 'dsh-mk-policy-row dsh-mk-policy-timing',
          'data-retry-field': dailyField, 'data-cooldown-editor': dailyField,
        },
          label(text, hint),
          h('div', { className: 'dsh-mk-policy-control' },
            h('select', {
              className: 'dsh-mk-input', 'data-field': dailyField + 'Mode', value: mode, disabled: busy !== '',
              onChange: (event) => {
                const next = event.target.value;
                if (next === '') {
                  setDraft({ ...current, [dailyField]: undefined, [msField]: undefined });
                } else if (next === 'duration') {
                  setDraft({ ...current, [dailyField]: '', [msField]: current[msField] ?? global?.[msField] ?? 60000 });
                } else {
                  setDraft({
                    ...current,
                    [dailyField]: current[dailyField] && current[dailyField] !== '' ? current[dailyField] : '08:00',
                    [msField]: undefined,
                  });
                }
              },
            },
              h('option', { value: '' }, t('inheritGlobal') + '：' + (globalModeOf(dailyField) === 'time'
                ? t('timeMode') : t('durationMode'))),
              h('option', { value: 'duration' }, t('durationMode')),
              h('option', { value: 'time' }, t('timeMode'))),
            shown === 'time'
              ? h('input', {
                className: 'dsh-mk-input dsh-mk-time-input', type: 'time', step: 60, 'data-field': dailyField,
                value: mode === 'time' ? current[dailyField] : '', disabled: busy !== '',
                placeholder: globalText(msField, dailyField),
                onChange: (event) => setDraft({
                  ...current,
                  [dailyField]: event.target.value === '' ? undefined : event.target.value,
                  [msField]: undefined,
                }),
              })
              : h('input', {
                className: 'dsh-mk-input', type: 'number', min: '0', step: 'any', 'data-field': 'pool_' + msField,
                value: owns(current[msField]) ? String(current[msField] / 60000) : '', disabled: busy !== '',
                placeholder: t('inheritGlobal') + '：' + globalText(msField, dailyField),
                onChange: (event) => setDraft({
                  ...current,
                  [msField]: event.target.value === '' ? undefined : Number(event.target.value) * 60000,
                  [dailyField]: event.target.value === '' ? (mode === '' ? undefined : current[dailyField]) : '',
                }),
              }),
            shown === 'time'
              ? h('div', { className: 'dsh-mk-presets' }, [['00:00', 'dailyMidnight'], ['08:00', 'dailyMorning']].map(([value, text]) =>
                h('button', {
                  key: value, type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', 'data-time': value,
                  disabled: busy !== '',
                  onClick: () => setDraft({ ...current, [dailyField]: value, [msField]: undefined }),
                }, t(text))))
              : h('span', { className: 'dsh-mk-unit' }, t('minuteUnit'))));
      };

      const timeOk = (value) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? ''));
      const numberOk = (value, integer = false) => Number.isFinite(value) && value >= 0
        && (!integer || Number.isInteger(value));
      const invalid = (owns(current.switchEveryCalls) && !numberOk(current.switchEveryCalls, true))
        || (owns(current.maxSwitchesPerStep) && !numberOk(current.maxSwitchesPerStep, true))
        || (owns(current.cooldownMaxMs) && !numberOk(current.cooldownMaxMs))
        || (current.cooldownDailyAt !== undefined && current.cooldownDailyAt !== ''
          && !timeOk(current.cooldownDailyAt))
        || (current.quotaDailyAt !== undefined && current.quotaDailyAt !== '' && !timeOk(current.quotaDailyAt))
        || (owns(current.cooldownMs) && !numberOk(current.cooldownMs))
        || (owns(current.quotaCooldownMs) && !numberOk(current.quotaCooldownMs));

      /** The edit to commit: an absent field goes back to the global policy. */
      const changes = () => ({
        switchEveryCalls: current.switchEveryCalls,
        maxSwitchesPerStep: current.maxSwitchesPerStep,
        cooldownMaxMs: current.cooldownMaxMs,
        requeueAfterCooldown: current.requeueAfterCooldown,
        modelBound: current.modelBound,
        cooldownMs: current.cooldownMs,
        cooldownDailyAt: current.cooldownDailyAt,
        quotaCooldownMs: current.quotaCooldownMs,
        quotaDailyAt: current.quotaDailyAt,
      });

      return h('section', { className: 'dsh-mk-card dsh-mk-pool-policy', 'data-section': 'poolPolicy' },
        h('div', { className: 'dsh-mk-card-head' },
          t('poolPolicy'),
          h('span', { className: 'dsh-mk-grow' }),
          h('span', { className: 'dsh-mk-hint' }, t('poolPolicyHint'))),
        h('div', { className: 'dsh-mk-card-body' },
          h('div', { className: 'dsh-mk-grid' },
            h('label', { className: 'dsh-mk-field' },
              h('span', null, t('strategy')),
              h('select', {
                className: 'dsh-mk-input', 'data-field': 'poolStrategy', value: pool.strategy, disabled: busy !== '',
                onChange: (event) => onUpdatePool(pool, { strategy: event.target.value }),
              }, h('option', { value: 'priority' }, t('strategyPriority')),
                h('option', { value: 'round-robin' }, t('strategyRoundRobin')))), 
          h('div', { className: 'dsh-mk-policy-grid' },
            timingRow('transient', t('cooldownTiming'), 'cooldownMs', 'cooldownDailyAt', t('cooldownMsHint')),
            timingRow('quota', t('quotaTiming'), 'quotaCooldownMs', 'quotaDailyAt', t('quotaCooldownMsHint')),
            numberRow('switchEveryCalls', t('switchEveryCalls'), t('switchEveryCallsHint')),
            numberRow('maxSwitchesPerStep', t('maxSwitchesPerStep'), t('maxSwitchesHint')),
            numberRow('cooldownMaxMs', t('cooldownMaxMs'), t('minutesHint')),
            h('div', { className: 'dsh-mk-policy-row', 'data-retry-field': 'requeueAfterCooldown' },
              label(t('requeueAfterCooldown'), t('requeueHint')),
              h('div', { className: 'dsh-mk-policy-control' },
                h('select', {
                  className: 'dsh-mk-input', 'data-field': 'pool_requeueAfterCooldown',
                  value: current.requeueAfterCooldown === undefined
                    ? '' : current.requeueAfterCooldown ? 'on' : 'off',
                  disabled: busy !== '',
                  onChange: (event) => set('requeueAfterCooldown',
                    event.target.value === '' ? undefined : event.target.value === 'on'),
                },
                  h('option', { value: '' }, t('inheritGlobal') + '：'
                    + (global?.requeueAfterCooldown === false ? t('fallbackOff') : t('fallbackOn'))),
                  h('option', { value: 'on' }, t('fallbackOn')),
                  h('option', { value: 'off' }, t('fallbackOff'))))),
            h('div', { className: 'dsh-mk-policy-row', 'data-retry-field': 'modelBound' },
              label(t('modelBound'), t('modelBoundHint')),
              h('div', { className: 'dsh-mk-policy-control' },
                h('select', {
                  className: 'dsh-mk-input', 'data-field': 'pool_modelBound',
                  value: current.modelBound === undefined ? '' : current.modelBound ? 'on' : 'off',
                  disabled: busy !== '',
                  onChange: (event) => set('modelBound', event.target.value === '' ? undefined : event.target.value === 'on'),
                },
                  h('option', { value: '' }, t('inheritGlobal') + '：' + (global?.modelBound === true ? t('fallbackOn') : t('fallbackOff'))),
                  h('option', { value: 'on' }, t('fallbackOn')),
                  h('option', { value: 'off' }, t('fallbackOff'))))))), 
          h('div', { className: 'dsh-mk-key-form-actions' },
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-btn-primary', 'data-action': 'savePoolRetry',
              disabled: busy !== '' || draft === null || invalid,
              onClick: () => void Promise.resolve(onSave?.(changes())).then((saved) => {
                if (saved) setDraft(null);
              }),
            }, busy === 'retry:' + pool.id ? t('saving') : t('save')),
            draft !== null ? h('button', {
              type: 'button', className: 'dsh-mk-btn', 'data-action': 'resetPoolRetry', disabled: busy !== '',
              onClick: () => setDraft(null),
            }, t('undo')) : null)));
    }

    /**
     * One pool's concurrent-dispatch policy.
     *
     * Kept apart from the rotation card because this is not a failover rule:
     * it decides which keys may work at the same time. The participating
     * subset lives on each key, so this card only owns the pool-wide switch,
     * the distribution strategy and the queue budget.
     */
    function ParallelSection({ t, busy, pool, onSave }) {
      const base = pool.parallel ?? { enabled: false, strategy: 'fill', waitMs: 30000 };
      const [draft, setDraft] = React.useState(null);
      const current = draft ?? base;
      const set = (field, value) => setDraft({ ...current, [field]: value });
      const keys = pool.keys ?? [];
      const enabledKeys = keys.filter((key) => key.enabled !== false);
      const eligible = enabledKeys.filter((key) => key.parallel !== false).length;
      const waitSeconds = Number.isFinite(current.waitMs) ? current.waitMs / 1000 : NaN;
      const validWait = Number.isFinite(waitSeconds) && waitSeconds >= 0 && waitSeconds <= 600;
      const label = (text, hint) => h('div', { className: 'dsh-mk-policy-label', title: hint || undefined },
        h('span', null, text),
        hint ? h('p', { className: 'dsh-mk-hint' }, hint) : null);

      return h('section', { className: 'dsh-mk-card', 'data-section': 'poolParallel' },
        h('div', { className: 'dsh-mk-card-head' },
          t('parallelPool'),
          h('span', { className: 'dsh-mk-grow' }),
          h('span', { className: 'dsh-mk-hint' }, t('parallelPoolHint'))),
        h('div', { className: 'dsh-mk-card-body' },
          h('label', { className: 'dsh-mk-check' },
            h('input', {
              type: 'checkbox', className: 'dsh-mk-switch', 'data-field': 'poolParallelEnabled',
              checked: current.enabled === true, disabled: busy !== '',
              onChange: (event) => set('enabled', event.target.checked),
            }),
            h('span', null, t('parallelEnabled'))),
          h('div', { className: 'dsh-mk-policy-grid' },
            h('div', { className: 'dsh-mk-policy-row', 'data-parallel-field': 'strategy' },
              label(t('parallelStrategy'), t('parallelIgnoresOrder')),
              h('div', { className: 'dsh-mk-policy-control' },
                h('select', {
                  className: 'dsh-mk-input', 'data-field': 'poolParallelStrategy',
                  value: current.strategy === 'balance' ? 'balance' : 'fill', disabled: busy !== '',
                  onChange: (event) => set('strategy', event.target.value),
                }, h('option', { value: 'fill' }, t('strategyFill')),
                  h('option', { value: 'balance' }, t('strategyBalance'))))),
            h('div', { className: 'dsh-mk-policy-row', 'data-parallel-field': 'waitMs' },
              label(t('parallelWait'), t('parallelWaitHint')),
              h('div', { className: 'dsh-mk-policy-control' },
                h('input', {
                  className: 'dsh-mk-input', type: 'number', min: '0', max: '600', step: '1',
                  'data-field': 'poolParallelWaitMs', disabled: busy !== '',
                  value: Number.isFinite(current.waitMs) ? String(current.waitMs / 1000) : '',
                  onChange: (event) => set('waitMs', event.target.value === '' ? NaN : Number(event.target.value) * 1000),
                }),
                h('span', { className: 'dsh-mk-unit' }, t('unitSecond'))))),
          h('p', { className: 'dsh-mk-hint' },
            t('parallelEligible') + '：' + eligible + ' / ' + enabledKeys.length),
          eligible === 0 ? h('p', { className: 'dsh-mk-hint' }, t('parallelNone')) : null,
          h('div', { className: 'dsh-mk-key-form-actions' },
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-btn-primary', 'data-action': 'savePoolParallel',
              disabled: busy !== '' || draft === null || !validWait,
              onClick: () => void Promise.resolve(onSave?.({
                enabled: current.enabled === true,
                strategy: current.strategy === 'balance' ? 'balance' : 'fill',
                waitMs: Math.round(waitSeconds * 1000),
              })).then((saved) => { if (saved !== false) setDraft(null); }),
            }, busy === 'parallel:' + pool.id ? t('saving') : t('save')),
            draft !== null ? h('button', {
              type: 'button', className: 'dsh-mk-btn', 'data-action': 'resetPoolParallel', disabled: busy !== '',
              onClick: () => setDraft(null),
            }, t('undo')) : null)));
    }

    function KeyImport({ pool, t, busy, onImport }) {
      const [name, setName] = React.useState('');
      const [value, setValue] = React.useState('');
      return h('details', { className: 'dsh-mk-import', 'data-section': 'addKey' },
        h('summary', { className: 'dsh-mk-btn dsh-mk-add-key' }, `＋ ${t('addKey')}`),
        h('div', { className: 'dsh-mk-draft-grid' },
          h('label', { className: 'dsh-mk-field' }, t('keyName'), h('input', { className: 'dsh-mk-input', 'data-field': 'newName', value: name, onChange: (event) => setName(event.target.value), placeholder: t('keyNameHint') })),
          h('label', { className: 'dsh-mk-field' }, t('keyValue'), h('input', { className: 'dsh-mk-input', type: 'password', autoComplete: 'new-password', 'data-field': 'newKey', value, onChange: (event) => setValue(event.target.value), placeholder: 'sk-…' }))),
        h('button', { type: 'button', className: 'dsh-mk-btn', disabled: busy !== '' || !value.trim(), onClick: async () => {
          const ref = `DSH_MK_${pool.id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_NEW`;
          if (await onImport(pool, [{ ref, name: name.trim(), value: value.trim() }])) { setName(''); setValue(''); }
        } }, t('save')));
    }

    /**
     * One key, as one row of an aligned table.
     *
     * Every column of the header above is answered here — name, credential,
     * status, calls, last result, cooldown — so a column can be read straight
     * down instead of each card being read across. Nothing hides behind a
     * click except the manual status, which is a small menu in the actions
     * cell because it is rarely used and must not eat a row.
     */
    function KeyCard(props) {
      const { pool, item, t, busy, onTest, onReveal, onChange, onRemove, onSubmit, revealed, revealEnabled, cooldownMinutes, transientMinutes, quotaDailyAt, cooldownDailyAt,
        index, total, onMove, dropTarget, testResult } = props;
      const [name, setName] = React.useState(item.name ?? '');
      const [value, setValue] = React.useState('');
      const [maxConcurrency, setMaxConcurrency] = React.useState(String(item.maxConcurrency ?? 0));
      const [parallel, setParallel] = React.useState(item.parallel !== false);
      const [renaming, setRenaming] = React.useState(false);
      const [dirty, setDirty] = React.useState(false);
      const nameInput = React.useRef(null);
      React.useEffect(() => {
        if (renaming) { nameInput.current?.focus(); nameInput.current?.select(); }
      }, [renaming]);
      React.useEffect(() => {
        if (dirty) return;
        setName(item.name ?? '');
        setMaxConcurrency(String(item.maxConcurrency ?? 0));
        setParallel(item.parallel !== false);
      }, [item.name, item.priority, item.maxConcurrency, item.parallel, dirty]);
      const asserting = busy === 'state:' + item.ref;
      const testing = busy === pool.id + ':' + item.ref;
      const saving = busy === 'save:' + item.ref;
      const busyHere = busy !== '';
      // An asserted status is not derived from traffic, so the row says so.
      const asserted = item.manual !== null && item.manual !== undefined;
      const paused = item.enabled !== true;

      const save = async () => {
        const limit = String(maxConcurrency).trim() === '' ? 0 : Number(maxConcurrency);
        const next = {
          name: name.trim(),
          priority: item.priority,
          maxConcurrency: limit,
          parallel: parallel === true,
        };
        if (value.trim() !== '') next.value = value.trim();
        if (await onSubmit(pool, item, next)) { setValue(''); setDirty(false); setRenaming(false); }
      };
      // Two places hold "the last test of this key": the single-key run this
      // panel remembers (`testResults`, for the spinner and its message) and
      // the persisted state that both a single test and a whole-pool run
      // write. The persisted one is not always older — a pool test finishes
      // after a single test — so the newer of the two wins. Preferring the
      // local copy unconditionally kept a failed single test pinned to its row
      // after a later pool run had already proved the key healthy.
      const stored = item.lastProbeResult
        ? { outcome: item.lastProbeResult, latencyMs: item.lastProbeMs, testedAt: item.lastProbeAt }
        : null;
      const localIsNewer = testResult !== undefined && testResult !== null
        && (!stored || (testResult.testedAt ?? 0) >= (stored.testedAt ?? 0));
      const result = localIsNewer ? testResult : stored;
      // Health outranks last-used history: an exhausted or paused key must not
      // keep an optimistic label just because it served before.
      const displayState = item.bucket === 'usable' && item.inUse ? 'inUse' : item.bucket;

      return h('div', {
        className: 'dsh-mk-key',
        'data-keyref': item.ref,
        'data-paused': paused ? 'true' : 'false',
        'data-inuse': displayState === 'inUse' ? 'true' : 'false',
        'data-bucket': item.bucket,
        'data-drop-target': dropTarget ? 'true' : 'false',
        'data-dragging': props.dragging ? 'true' : 'false',
        'data-grabbed': props.grabbed ? 'true' : 'false',
      },
        h('div', { className: 'dsh-mk-key-surface' },
        h('div', { className: 'dsh-mk-key-row dsh-mk-key-head' },
          // — order: drag handle + the position it sits at
          h('div', { className: 'dsh-mk-key-lead' },
            h('button', {
              type: 'button', className: 'dsh-mk-drag', draggable: false,
              'data-action': 'drag', title: t('dragKey'), 'aria-label': t('dragKey'), disabled: busyHere,
              onDragStart: (event) => event.preventDefault(),
              onPointerDown: props.onPointerDown,
              onKeyDown: (event) => {
                if (event.key === 'ArrowUp' && index > 0) { event.preventDefault(); onMove(-1); }
                if (event.key === 'ArrowDown' && index < total - 1) { event.preventDefault(); onMove(1); }
              },
            }, '⠿'),
            h('span', { className: 'dsh-mk-rank', title: t('priority') }, String((index ?? 0) + 1).padStart(2, '0'))),

          // — name
          h('div', { className: 'dsh-mk-key-name-cell' },
            renaming || !item.name ? h('input', {
              className: 'dsh-mk-input dsh-mk-name-input', type: 'text', ref: nameInput,
              'data-field': 'name', 'aria-label': t('keyName'), value: name, disabled: busyHere,
              placeholder: t('keyNameHint'),
              onChange: (event) => { setName(event.target.value); setDirty(true); },
              onKeyDown: (event) => {
                if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
                if (event.key === 'Enter') { event.preventDefault(); if (!busyHere) void save(); }
                if (event.key === 'Escape') {
                  event.stopPropagation(); setName(item.name ?? ''); setDirty(value.trim() !== ''); setRenaming(false);
                }
              },
            }) : h('button', {
              type: 'button', className: 'dsh-mk-key-name', title: t('renameHint'), disabled: busyHere,
              onDoubleClick: () => setRenaming(true),
              onKeyDown: (event) => { if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); setRenaming(true); } },
            }, name || keyLabel(item)),
            h('div', { className: 'dsh-mk-key-meta' },
              asserted ? h('span', { className: 'dsh-mk-badge', 'data-bucket': item.bucket }, t('manual')) : null,
              h('span', { className: 'dsh-mk-meta-chip dsh-mk-key-priority', title: t('priority') + ' ' + item.priority }, '#' + item.priority),
              item.lastUsedAt ? h('span', { className: 'dsh-mk-key-lastused', title: t('since') },
                relativeTime(item.lastUsedAt, t)) : null)),

          // — credential
          h('div', { className: 'dsh-mk-key-form' },
            h('label', { className: 'dsh-mk-field dsh-mk-secret-field' },
              h('span', null, t('keyValue')),
              h('input', {
                className: 'dsh-mk-input dsh-mk-mono',
                type: 'password',
                'data-field': 'key',
                autoComplete: 'new-password',
                value,
                disabled: busyHere,
                placeholder: item.credential?.configured === false
                  ? t('keyValueMissing')
                  : t('keyValueKeep') + (item.tail && item.tail !== '***' ? '：****' + item.tail : ''),
                title: item.credential?.configured === false
                  ? t('keyValueMissing')
                  : t('keyValueKeep') + (item.tail && item.tail !== '***' ? '：****' + item.tail : ''),
                onChange: (event) => { setValue(event.target.value); setDirty(true); },
              })),
            h('div', { className: 'dsh-mk-key-form-actions' },
              h('button', {
                type: 'button',
                className: 'dsh-mk-btn dsh-mk-reveal-button',
                'data-action': 'reveal',
                title: revealed?.value ? t('hide') : t('reveal'),
                'aria-label': revealed?.value ? t('hide') : t('reveal'),
                'aria-pressed': !!revealed?.value,
                disabled: busyHere || !revealEnabled || item.credential?.configured === false,
                onClick: () => onReveal(item.ref),
              }, h('svg', {
                className: 'dsh-mk-eye', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
                strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
              },
                h('path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z' }),
                h('circle', { cx: 12, cy: 12, r: 3 }), revealed?.value ? h('path', { d: 'm3 3 18 18' }) : null)))),

          // — concurrency limits
          h('div', { className: 'dsh-mk-key-limits' },
            h('label', { className: 'dsh-mk-limit-field', title: t('maxConcurrencyHint') },
              h('span', null, t('maxConcurrency')),
              h('input', {
                className: 'dsh-mk-input dsh-mk-limit-input', type: 'number', min: '0', step: '1',
                'data-field': 'maxConcurrency', value: maxConcurrency, disabled: busyHere,
                onChange: (event) => { setMaxConcurrency(event.target.value); setDirty(true); },
              }),
              h('span', null, t('unitConcurrent'))),
            h('label', { className: 'dsh-mk-limit-check', title: t('parallelKeyHint') },
              h('input', {
                type: 'checkbox', className: 'dsh-mk-switch', 'data-field': 'parallelKey',
                checked: parallel, disabled: busyHere,
                onChange: (event) => { setParallel(event.target.checked); setDirty(true); },
              }),
              h('span', null, t('parallelKey'))),
            item.maxConcurrency > 0 || (item.inFlightTotal ?? 0) > 0
              ? h('span', {
                className: 'dsh-mk-limit-usage dsh-mk-meta-chip', 'data-field': 'inFlightUsage',
                'data-full': item.maxConcurrency > 0 && (item.inFlightTotal ?? 0) >= item.maxConcurrency ? 'true' : 'false',
                title: t('maxConcurrencyHint'),
              }, t('inFlightShort') + ' ' + String(item.inFlightTotal ?? 0)
                + (item.maxConcurrency > 0 ? ' / ' + item.maxConcurrency : ''))
              : null,
            h('span', { className: 'dsh-mk-hint' }, t('maxConcurrencyHint'))),

          // — health
          h('div', { className: 'dsh-mk-key-health' },
          h('span', { className: 'dsh-mk-key-status', 'data-state': displayState, 'data-bucket': item.bucket }, t(displayState)),

          // — calls
          h('span', { className: 'dsh-mk-cell dsh-mk-key-calls', title: t('successCalls') },
            h('span', { className: 'dsh-mk-cell-label' }, t('callsColumn')),
            String(item.successCount ?? 0)),

          // — last result
          h('span', {
            className: 'dsh-mk-meta-chip dsh-mk-test-result', 'data-outcome': result?.outcome ?? 'untested', role: 'status',
            title: result ? t('testedAt') + '：' + formatTestTime(result.testedAt) + (result.message ? '\n' + result.message : '') : undefined,
          },
            h('b', null, testing ? t('testing') : result ? outcomeLabel(result.outcome, t) : t('untested')),
            result && !testing ? ' · ' + formatDuration(result.latencyMs) : null),

          // — cooldown
          item.cooldownMs > 0
            ? h('span', { className: 'dsh-mk-meta-chip dsh-mk-key-cooldown', title: t('cooldown') + ' ' + formatCooldown(item.cooldownMs, t) },
              h('span', { className: 'dsh-mk-cell-label' }, t('cooldownColumn')),
              formatCooldown(item.cooldownMs, t))
            : h('span', { className: 'dsh-mk-cell dsh-mk-key-cooldown dsh-mk-empty-cell', 'aria-hidden': 'true' },
              h('span', { className: 'dsh-mk-cell-label' }, t('cooldownColumn')), '—')),

          // — actions
          h('div', { className: 'dsh-mk-key-actions-cell' },
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-icon-btn', 'data-action': 'test',
              disabled: busyHere || dirty || item.credential?.configured === false,
              title: dirty ? t('saveBeforeTest') : t('testCost'), 'aria-label': t('test'),
              onClick: () => onTest(pool.id, item.ref),
            }, h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
              h('path', { d: 'M3 12h4l2.5-6 4 12L16 12h5' }))),
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-icon-btn', 'data-action': 'toggle',
              'data-paused': paused ? 'true' : 'false', disabled: busyHere,
              'aria-pressed': paused ? 'false' : 'true',
              title: paused ? t('resume') : t('pause'), 'aria-label': paused ? t('resume') : t('pause'),
              onClick: () => onChange(pool.id, item.ref, { enabled: paused }),
            }, paused
              ? h('svg', { viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' }, h('path', { d: 'M8 5v14l11-7z' }))
              : h('svg', { viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' }, h('path', { d: 'M7 5h4v14H7zM13 5h4v14h-4z' }))),
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-icon-btn', 'data-action': 'up', title: t('moveUp'),
              'aria-label': t('moveUp'), disabled: busyHere || index === 0, onClick: () => onMove(-1),
            }, h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
              h('path', { d: 'M12 19V5M6 11l6-6 6 6' }))),
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-icon-btn', 'data-action': 'down', title: t('moveDown'),
              'aria-label': t('moveDown'), disabled: busyHere || index === total - 1, onClick: () => onMove(1),
            }, h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
              h('path', { d: 'M12 5v14M18 13l-6 6-6-6' }))),
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-icon-btn dsh-mk-btn-primary', 'data-action': 'save',
              disabled: busyHere || !dirty, title: saving ? t('saving') : t('save'), 'aria-label': t('save'),
              onClick: save,
            }, h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
              h('path', { d: 'm5 12.5 4.5 4.5L19 7' }))),
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-icon-btn dsh-mk-btn-quiet dsh-mk-btn-danger', 'data-action': 'remove',
              disabled: busyHere, title: t('removeKey'), 'aria-label': t('removeKey'),
              onClick: () => onRemove(pool.id, item.ref),
            }, h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
              h('path', { d: 'M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V5h6v2' }))),
            h('details', { className: 'dsh-mk-manual' },
              h('summary', { className: 'dsh-mk-btn dsh-mk-btn-quiet dsh-mk-more', title: t('advanced'), 'aria-label': t('advanced') }, '⋯'),
              h('div', { className: 'dsh-mk-manual-menu' },
                h('p', { className: 'dsh-mk-hint' }, t('manualHint')),
                asserting ? h('span', { className: 'dsh-mk-hint' }, t('saving')) : null,
                item.bucket === 'unreachable'
                  ? h('button', {
                    type: 'button', className: 'dsh-mk-btn', disabled: busyHere, 'data-action': 'clear',
                    onClick: () => onChange(pool.id, item.ref, { state: 'healthy' }),
                  }, t('clearState'))
                  : h('button', {
                    type: 'button', className: 'dsh-mk-btn', disabled: busyHere, 'data-action': 'markUnreachable',
                    onClick: () => onChange(pool.id, item.ref, {
                      state: 'unreachable', ...(cooldownDailyAt ? { dailyAt: cooldownDailyAt } : { minutes: transientMinutes }),
                    }),
                  }, t('markUnreachable')),
                item.bucket === 'exhausted'
                  ? h('button', {
                    type: 'button', className: 'dsh-mk-btn', disabled: busyHere, 'data-action': 'clear',
                    onClick: () => onChange(pool.id, item.ref, { state: 'healthy' }),
                  }, t('clearState'))
                  : h('button', {
                    type: 'button', className: 'dsh-mk-btn', disabled: busyHere, 'data-action': 'markExhausted',
                    onClick: () => onChange(pool.id, item.ref, {
                      state: 'exhausted', ...(quotaDailyAt ? { dailyAt: quotaDailyAt } : { minutes: cooldownMinutes }),
                    }),
                  }, t('markExhausted')))))),
        revealed?.value ? h('div', { className: 'dsh-mk-reveal', role: 'status' }, revealed.value) : null,
        result?.message ? h('span', { className: 'dsh-mk-hint dsh-mk-probe-message' }, result.message) : null,
        dirty ? h('span', { className: 'dsh-mk-hint dsh-mk-probe-message' }, t('saveBeforeTest')) : null));
    }

    function SecuritySection({ t, busy, state, onSave }) {
      const [draft, setDraft] = React.useState(null);
      const current = draft ?? { revealEnabled: state.revealEnabled, timeoutMs: state.probe?.timeoutMs ?? 60000, concurrency: state.probe?.concurrency ?? 1, intervalMs: state.probe?.intervalMs ?? 3000 };
      const set = (field, value) => setDraft({ ...current, [field]: value });
      return h('section', { className: 'dsh-mk-card', 'data-section': 'security' },
        h('div', { className: 'dsh-mk-card-head' }, t('securityTitle')),
        h('div', { className: 'dsh-mk-card-body' },
          h('label', { className: 'dsh-mk-check' }, h('input', { type: 'checkbox', checked: current.revealEnabled,
            onChange: (event) => set('revealEnabled', event.target.checked) }), t('allowReveal')),
          h('p', { className: 'dsh-mk-hint' }, t('revealWarning')),
          h('div', { className: 'dsh-mk-grid' },
            h('label', { className: 'dsh-mk-field' }, h('span', null, t('timeout')),
              h('div', { className: 'dsh-mk-field-row' },
                h('input', { className: 'dsh-mk-input', 'data-field': 'timeoutMs', type: 'number', min: 1, value: current.timeoutMs / 1000, onChange: (event) => set('timeoutMs', Number(event.target.value) * 1000) }),
                h('span', { className: 'dsh-mk-unit' }, t('unitSecond')))),
            h('label', { className: 'dsh-mk-field' }, h('span', null, t('concurrency')),
              h('div', { className: 'dsh-mk-field-row' },
                h('input', { className: 'dsh-mk-input', 'data-field': 'concurrency', type: 'number', min: 1, max: 16, value: current.concurrency, onChange: (event) => set('concurrency', Number(event.target.value)) }),
                h('span', { className: 'dsh-mk-unit' }, t('unitKeys')))),
            h('label', { className: 'dsh-mk-field' }, h('span', null, t('probeInterval')),
              h('div', { className: 'dsh-mk-field-row' },
                h('input', { className: 'dsh-mk-input', 'data-field': 'probeInterval', type: 'number', min: 0, max: 60, value: current.intervalMs / 1000, onChange: (event) => set('intervalMs', Number(event.target.value) * 1000) }),
                h('span', { className: 'dsh-mk-unit' }, t('unitSecond'))))),
          h('p', { className: 'dsh-mk-hint' }, t('probeHint')),
          h('p', { className: 'dsh-mk-hint' }, t('testCost')),
          h('div', { className: 'dsh-mk-key-form-actions' }, h('button', { type: 'button', className: 'dsh-mk-btn dsh-mk-btn-primary',
            disabled: busy !== '' || !Number.isFinite(current.intervalMs) || current.intervalMs < 0 || current.intervalMs > 60000 || current.timeoutMs < 1000 || !Number.isInteger(current.concurrency) || current.concurrency < 1 || current.concurrency > 16,
            onClick: () => onSave(current) }, t('save')))));
    }

    /** Rotation policy: the knobs that decide when a key is set aside. */
    function PolicySection(props) {
      const { t, busy, retry, onSave } = props;
      const [draft, setDraft] = React.useState(null);
      const [modes, setModes] = React.useState({});
      const [timeDrafts, setTimeDrafts] = React.useState({});
      const current = draft ?? {
        cooldownMs: retry?.cooldownMs ?? 60000,
        quotaCooldownMs: retry?.quotaCooldownMs ?? 1800000,
        cooldownDailyAt: retry?.cooldownDailyAt ?? '',
        quotaDailyAt: retry?.quotaDailyAt ?? '',
        cooldownMaxMs: retry?.cooldownMaxMs ?? 600000,
        switchEveryCalls: retry?.switchEveryCalls ?? 0,
        maxSwitchesPerStep: retry?.maxSwitchesPerStep ?? 0,
        requeueAfterCooldown: retry?.requeueAfterCooldown !== false,
        modelBound: retry?.modelBound === true,
      };
      const set = (field, value) => setDraft({ ...current, [field]: value });
      const modeFor = (field) => modes[field] ?? (current[field] ? 'time' : 'duration');
      const scale = (field) => (field.endsWith('Ms') ? 60000 : 1);

      // Same settings row as the pool page: meaning on the left, value on the
      // right, one line each.
      const label = (text, hint) => h('div', { className: 'dsh-mk-policy-label', title: hint || undefined },
        h('span', null, text),
        hint ? h('p', { className: 'dsh-mk-hint' }, hint) : null);

      const unitFor = (field) => (field.endsWith('Ms') ? t('minuteUnit')
        : field === 'switchEveryCalls' ? t('unitTimes') : t('unitKeys'));
      const numberControl = (field) => h(React.Fragment, null,
        h('input', {
          className: 'dsh-mk-input', type: 'number', min: '0', step: scale(field) > 1 ? 'any' : '1',
          'data-field': field, disabled: busy !== '',
          value: Number.isFinite(current[field]) ? String(current[field] / scale(field)) : '',
          onChange: (event) => set(field, event.target.value === '' ? NaN : Number(event.target.value) * scale(field)),
        }),
        h('span', { className: 'dsh-mk-unit' }, unitFor(field)),
        scale(field) > 1 ? h('div', { className: 'dsh-mk-presets' }, [5, 10, 300].map((minutes) => h('button', {
          key: minutes, type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', disabled: busy !== '',
          onClick: () => set(field, minutes * 60000), 'data-minutes': minutes,
        }, String(minutes)))) : null);

      const numberRow = (field, text, hint) => h('div', {
        key: field, className: 'dsh-mk-policy-row', 'data-retry-field': field,
      }, label(text, hint), h('div', { className: 'dsh-mk-policy-control' }, numberControl(field)));

      const timingRow = (field, text, durationField, hint) => h('div', {
        key: field, className: 'dsh-mk-policy-row', 'data-retry-field': field, 'data-cooldown-editor': field,
      },
        label(text, hint),
        h('div', { className: 'dsh-mk-policy-control' },
          h('select', {
            className: 'dsh-mk-input', 'data-field': field + 'Mode', value: modeFor(field), disabled: busy !== '',
            onChange: (event) => {
              const next = event.target.value;
              setModes({ ...modes, [field]: next });
              if (current[field]) setTimeDrafts({ ...timeDrafts, [field]: current[field] });
              set(field, next === 'time' ? timeDrafts[field] ?? (current[field] || '08:00') : '');
            },
          }, h('option', { value: 'duration' }, t('durationMode')), h('option', { value: 'time' }, t('timeMode'))),
          modeFor(field) === 'time'
            ? h(React.Fragment, null,
              h('input', {
                className: 'dsh-mk-input dsh-mk-time-input', type: 'time', step: 60, 'data-field': field,
                value: current[field], disabled: busy !== '',
                onChange: (event) => {
                  set(field, event.target.value);
                  setTimeDrafts({ ...timeDrafts, [field]: event.target.value });
                },
              }),
              h('div', { className: 'dsh-mk-presets' }, [['00:00', 'dailyMidnight'], ['08:00', 'dailyMorning']].map(([value, text]) =>
                h('button', {
                  key: value, type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', 'data-time': value,
                  disabled: busy !== '',
                  onClick: () => { set(field, value); setTimeDrafts({ ...timeDrafts, [field]: value }); },
                }, t(text)))))
            : numberControl(durationField)));

      const validTime = (field) => modeFor(field) !== 'time' || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(current[field]);
      const numericFields = ['switchEveryCalls', 'maxSwitchesPerStep',
        ...(modeFor('cooldownDailyAt') === 'duration' ? ['cooldownMs', 'cooldownMaxMs'] : []),
        ...(modeFor('quotaDailyAt') === 'duration' ? ['quotaCooldownMs'] : [])];

      return h('section', { className: 'dsh-mk-card', 'data-section': 'policy' },
        h('div', { className: 'dsh-mk-card-head' },
          t('policy'),
          h('span', { className: 'dsh-mk-grow' }),
          h('span', { className: 'dsh-mk-hint' }, t('policyScope'))),
        h('div', { className: 'dsh-mk-card-body' },
          h('div', { className: 'dsh-mk-policy-grid' },
            timingRow('cooldownDailyAt', t('cooldownTiming'), 'cooldownMs', t('cooldownMsHint')),
            timingRow('quotaDailyAt', t('quotaTiming'), 'quotaCooldownMs', t('quotaCooldownMsHint')),
            numberRow('switchEveryCalls', t('switchEveryCalls'), t('switchEveryCallsHint')),
            numberRow('maxSwitchesPerStep', t('maxSwitchesPerStep'), t('maxSwitchesHint')),
            // The growth ceiling only means something in duration mode.
            modeFor('cooldownDailyAt') === 'duration'
              ? numberRow('cooldownMaxMs', t('cooldownMaxMs'), t('minutesHint'))
              : null,
            h('div', { className: 'dsh-mk-policy-row', 'data-retry-field': 'requeueAfterCooldown' },
              label(t('requeueAfterCooldown'), t('requeueHint')),
              h('div', { className: 'dsh-mk-policy-control' },
                h('label', { className: 'dsh-mk-check dsh-mk-policy-own' },
                  h('input', {
                    type: 'checkbox', 'data-field': 'requeueAfterCooldown',
                    checked: current.requeueAfterCooldown === true, disabled: busy !== '',
                    onChange: (event) => set('requeueAfterCooldown', event.target.checked),
                  }),
                  h('span', null, current.requeueAfterCooldown === true ? t('fallbackOn') : t('fallbackOff'))))),
            h('div', { className: 'dsh-mk-policy-row', 'data-retry-field': 'modelBound' },
              label(t('modelBound'), t('modelBoundHint')),
              h('div', { className: 'dsh-mk-policy-control' },
                h('label', { className: 'dsh-mk-check dsh-mk-policy-own' },
                  h('input', {
                    type: 'checkbox', className: 'dsh-mk-switch', 'data-field': 'modelBound',
                    checked: current.modelBound === true, disabled: busy !== '',
                    onChange: (event) => set('modelBound', event.target.checked),
                  }),
                  h('span', null, current.modelBound === true ? t('fallbackOn') : t('fallbackOff')))))),
          h('div', { className: 'dsh-mk-key-form-actions' },
            h('button', {
              type: 'button', className: 'dsh-mk-btn dsh-mk-btn-primary', 'data-action': 'savePolicy',
              disabled: busy !== '' || numericFields.some((field) => !Number.isFinite(current[field]) || current[field] < 0)
                || !validTime('cooldownDailyAt') || !validTime('quotaDailyAt')
                || (modeFor('cooldownDailyAt') === 'duration' && current.cooldownMaxMs < current.cooldownMs)
                || !Number.isInteger(current.switchEveryCalls) || !Number.isInteger(current.maxSwitchesPerStep),
              onClick: () => onSave({
                ...current,
                cooldownMs: Number.isFinite(current.cooldownMs) && current.cooldownMs >= 0 ? current.cooldownMs : retry?.cooldownMs ?? 60000,
                cooldownMaxMs: Number.isFinite(current.cooldownMaxMs) && current.cooldownMaxMs >= 0 ? current.cooldownMaxMs : retry?.cooldownMaxMs ?? 600000,
                quotaCooldownMs: Number.isFinite(current.quotaCooldownMs) && current.quotaCooldownMs >= 0 ? current.quotaCooldownMs : retry?.quotaCooldownMs ?? 1800000,
              }),
            }, busy === 'policy' ? t('saving') : t('save')))));
    }

    /** The final fallback route, with a two-level picker. */
    function FallbackSection(props) {
      const { t, busy, providers, fallback, onSave } = props;
      const [enabled, setEnabled] = React.useState(fallback?.enabled === true);
      const [provider, setProvider] = React.useState(fallback?.provider ?? '');
      const [model, setModel] = React.useState(fallback?.model ?? '');
      const routes = providers.filter((row) => (row.models ?? []).length > 0);
      const active = routes.find((row) => row.id === provider) ?? routes[0];
      const models = active?.models ?? [];
      const chosenModel = models.some((row) => row.id === model) ? model : (models[0]?.id ?? '');

      return h('section', { className: 'dsh-mk-card', 'data-section': 'fallback' },
        h('div', { className: 'dsh-mk-card-head' },
          t('fallback'),
          h('span', { className: 'dsh-mk-grow' }),
          fallback?.enabled && fallback?.provider
            ? h('span', { className: 'dsh-mk-tag' }, `${fallback.provider}/${fallback.model}`)
            : h('span', { className: 'dsh-mk-hint' }, t('fallbackOff'))),
        h('div', { className: 'dsh-mk-card-body' },
          h('label', { className: 'dsh-mk-check' },
            h('input', {
              type: 'checkbox',
              'data-field': 'fallbackEnabled',
              checked: enabled,
              onChange: (event) => setEnabled(event.target.checked),
            }),
            h('span', null, t('fallbackEnable')),
            h('span', { className: 'dsh-mk-hint' }, t('fallbackHint'))),
          enabled ? h('div', { className: 'dsh-mk-grid' },
            h('label', { className: 'dsh-mk-field' },
              h('span', null, t('provider')),
              h('select', {
                className: 'dsh-mk-input',
                'data-field': 'fallbackProvider',
                value: active?.id ?? '',
                onChange: (event) => {
                  setProvider(event.target.value);
                  setModel('');
                },
              }, routes.length === 0
                ? h('option', { value: '' }, t('noProviders'))
                : routes.map((row) => h('option', { key: row.id, value: row.id }, row.name || row.id)))),
            h('label', { className: 'dsh-mk-field' },
              h('span', null, t('model')),
              h('select', {
                className: 'dsh-mk-input',
                'data-field': 'fallbackModel',
                value: chosenModel,
                onChange: (event) => setModel(event.target.value),
              }, models.length === 0
                ? h('option', { value: '' }, t('noModels'))
                : models.map((row) => h('option', { key: row.id, value: row.id }, row.name || row.id)))))
            : null,
          h('div', { className: 'dsh-mk-key-form-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-mk-btn dsh-mk-btn-primary',
              'data-action': 'saveFallback',
               disabled: busy !== '' || (enabled && (!active || !chosenModel)),
               onClick: () => onSave({ enabled, provider: active?.id ?? '', model: chosenModel }),
            }, busy === 'fallback' ? t('saving') : t('save')),
            enabled ? h('button', {
              type: 'button',
              className: 'dsh-mk-btn',
              'data-action': 'clearFallback',
              disabled: busy !== '',
              onClick: () => {
                setEnabled(false);
                onSave({ enabled: false, provider: '', model: '' });
              },
            }, t('fallbackClear')) : null)));
    }

    /** Create a pool with separate name/password fields for each draft key.
     * The form stays collapsed when pools exist; unsaved rows survive toggling.
     * Refs are generated internally, never supplied in plaintext config.
     */
    function AddPool(props) {
      const { providers, t, busy, onSubmit, initiallyOpen, open: openProp, onToggle } = props;
      const [expanded, setExpanded] = React.useState(initiallyOpen === true);
      // Controlled when the picker's "add a pool" button owns the open state.
      const isOpen = openProp ?? expanded;
      const [poolId, setPoolId] = React.useState('');
      const [provider, setProvider] = React.useState('');
      const [rows, setRows] = React.useState([{ id: 1, name: '', value: '' }]);
      const [note, setNote] = React.useState('');

      const route = provider !== '' ? provider : (providers[0]?.id ?? '');

      const submit = async () => {
        const id = poolId.trim().replace(/[^\p{L}\p{N}_-]/gu, '-').replace(/^-+|-+$/g, '');
        if (id === '') {
          setNote(t('needPoolName'));
          return;
        }
        if (route === '') {
          setNote(t('needProvider'));
          return;
        }
        const keys = rows.map((row, index) => ({ ref: `DSH_MK_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${index + 1}`, name: row.name.trim(), value: row.value.trim() }));
        if (keys.some((row) => !row.value)) {
          setNote(t('needKeys'));
          return;
        }
        setNote('');
        if (await onSubmit({ id, provider: route, keys })) { setRows([{ id: 1, name: '', value: '' }]); setPoolId(''); }
      };

      return h('section', { className: 'dsh-mk-card dsh-mk-create', 'data-section': 'addPool', hidden: !isOpen },
        h('div', { className: 'dsh-mk-card-head' },
          h('span', null, t('addPool')),
          h('span', { className: 'dsh-mk-grow' }),
          h('button', {
            type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', 'data-action': 'cancelNewPool',
            title: t('close'), 'aria-label': t('close'), disabled: busy !== '',
            onClick: () => (onToggle ? onToggle(false) : setExpanded(false)),
          }, '×')),
        h('div', { className: 'dsh-mk-card-body dsh-mk-grid' },
          h('label', null,
            h('span', null, t('provider')),
            h('select', {
              className: 'dsh-mk-input',
              value: route,
              onChange: (event) => setProvider(event.target.value),
            }, providers.length === 0
              ? h('option', { value: '' }, t('noProviders'))
              : providers.map((item) => h('option', { key: item.id, value: item.id }, item.name || item.id)))),
          h('label', null,
            h('span', null, t('poolName')),
            h('input', {
              className: 'dsh-mk-input',
              value: poolId,
              'data-field': 'poolName',
              placeholder: t('poolName'),
              onChange: (event) => setPoolId(event.target.value),
            })),
          h('div', { className: 'dsh-mk-drafts' }, rows.map((row, index) => h('div', { key: row.id, className: 'dsh-mk-draft-row', 'data-draft-key': index },
            h('span', { className: 'dsh-mk-rank' }, String(index + 1).padStart(2, '0')),
            h('label', { className: 'dsh-mk-field' }, t('keyName'), h('input', { className: 'dsh-mk-input', value: row.name, 'data-field': 'draftName',
              placeholder: t('keyNameHint'), onChange: (event) => setRows(rows.map((item) => item.id === row.id ? { ...item, name: event.target.value } : item)) })),
            h('label', { className: 'dsh-mk-field' }, t('keyValue'), h('input', { className: 'dsh-mk-input', type: 'password', autoComplete: 'new-password', value: row.value, 'data-field': 'draftKey',
              placeholder: 'sk-…', onChange: (event) => setRows(rows.map((item) => item.id === row.id ? { ...item, value: event.target.value } : item)) })),
            h('button', { type: 'button', className: 'dsh-mk-btn dsh-mk-btn-quiet', 'aria-label': t('removeKey'), disabled: busy !== '' || rows.length === 1,
              onClick: () => setRows(rows.filter((item) => item.id !== row.id)) }, '×'))),
          h('button', { type: 'button', className: 'dsh-mk-btn dsh-mk-add-key', disabled: busy !== '' || rows.length >= 64,
            onClick: () => setRows([...rows, { id: Math.max(...rows.map((row) => row.id)) + 1, name: '', value: '' }]) }, `＋ ${t('addKey')}`)),
          h('div', { className: 'dsh-mk-form-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-mk-btn',
              disabled: busy !== '' || providers.length === 0,
              onClick: submit,
            }, busy === 'add-pool' ? t('saving') : t('save')),
            note !== '' ? h('span', { className: 'dsh-mk-err' }, note) : null)));
    }

    /** Parse one `event:`/`data:` SSE frame. */
    function parseFrame(raw) {
      let event = 'message';
      const dataLines = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) return null;
      try {
        return { event, data: JSON.parse(dataLines.join('\n')) };
      } catch {
        return null;
      }
    }

    // ------------------------------------------------------------------ apply

    /**
     * A class component is the only way to catch a child's render throw in
     * React. Kept tiny and side-effect free: a crashed panel must degrade to a
     * label, never blank the slot.
     */
    class Boundary extends React.Component {
      constructor(p) {
        super(p);
        this.state = { error: null };
      }

      static getDerivedStateFromError(error) {
        return { error };
      }

      componentDidCatch(error) {
        // Reporting is best effort: a console that throws must not cascade.
        bestEffort(() => console.error('[dsh-multi-key] panel crashed', error));
      }

      render() {
        if (this.state.error) {
          return h('span', { className: 'dsh-mk-err', title: String(this.state.error) }, 'dsh-multi-key: error');
        }
        return this.props.children;
      }
    }

    /**
     * Register one resource defensively.
     *
     * `apply` runs inside the browser module loader, and a throw from it fails
     * the whole plugin — every seat it would have contributed goes blank. Each
     * registration therefore gets its own guard, so one unavailable slot (an
     * older build, a renamed seat, a missing service) costs exactly that seat
     * and nothing else. The failure is still reported, because a silent skip is
     * how a plugin looks "installed" while contributing nothing.
     *
     * @param {object} ctx - the client plugin context.
     * @param {string} label - name used in the diagnostic.
     * @param {() => (() => void)} register - returns a disposer.
     * @returns {void}
     */
    function guardedEffect(ctx, label, register) {
      ctx.effect(() => {
        try {
          const dispose = register();
          return typeof dispose === 'function' ? dispose : () => {};
        } catch (error) {
          bestEffort(() => console.error(`[dsh-multi-key] ${label} unavailable`, error));
          return () => {};
        }
      }, `dsh-multi-key: ${label}`);
    }

    /**
     * Register into one named slot, refusing a slot this build does not declare.
     *
     * `ctx.slots.inject(unknownKey, …)` is a **silent** no-op: the callback
     * never runs, no error is thrown, and the plugin ends up with no interface
     * while still looking installed. That is exactly how an earlier version of
     * this plugin shipped with an unreachable settings page. Seat names are
     * therefore checked against the slot catalog the injection actually
     * consults, and a miss is reported rather than swallowed.
     *
     * @param {object} ctx - the client plugin context.
     * @param {string} slot - the slot key to contribute to.
     * @param {() => (() => void)} register - returns the injection disposer.
     * @returns {void}
     */
    function injectSeat(ctx, slot, register) {
      guardedEffect(ctx, `seat ${slot}`, () => {
        if (!ctx.slots) return () => {};
        const catalog = ctx.slots.catalog ?? ctx.slots.declarations ?? ctx.slots.slots;
        if (catalog !== undefined) {
          const known = typeof catalog.has === 'function'
            ? catalog.has(slot)
            : typeof catalog === 'object' && catalog !== null && Object.hasOwn(catalog, slot);
          if (!known) {
            bestEffort(() => console.error(
              `[dsh-multi-key] this build declares no slot "${slot}"; the contribution is skipped. `
              + 'Check the slot name against Slots.listSubTree.',
            ));
            return () => {};
          }
        }
        return ctx.slots.inject(slot, register);
      });
    }

    function apply(ctx) {
      const store = createStore();
      guardedEffect(ctx, 'styles', () => insertStyles(ctx));
      guardedEffect(ctx, 'dictionaries', () => (
        ctx.locale?.register?.(NS, { en, zh }) ?? (() => {})
      ));
      guardedEffect(ctx, 'status polling', () => startPolling(store));

      // The chip is a list-slot entry in the session header's right-aligned
      // utilities. `replaceRisk` there is `none`, so contributing never shadows
      // shipped controls; the header's far-right `corner` is a *single* slot
      // already occupied by the sidebar-toggle expand button, which is why this
      // plugin does not use it. The chip is also the only seat that is always
      // reachable, which is why the panel it opens can configure everything.
      injectSeat(ctx, 'conversation.session.header.utilities', () => ctx.slots.register(
        {
          name: 'conversation.session.header.utilities',
          id: 'dsh-multi-key-status',
          order: 40,
          label: () => translator(ctx, en)('chipLabel'),
          locale: NS,
        },
        () => h(Boundary, null, h(StatusChip, { store, ctx })),
      ));

      // The panel also gets a real Settings page, so a user who never opens a
      // session can still reach it.
      //
      // `settings.section` is the list slot that adds a page to the Settings
      // sidebar — the same seat `ui-settings-models` uses for its Models page.
      // An earlier version of this plugin targeted `settings.plugin.item`,
      // which is not a declared slot in this build: the registration was simply
      // dropped, and the plugin ended up with no reachable configuration UI at
      // all. Only slots the live catalog declares are used here now.
      injectSeat(ctx, 'settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: NS,
        order: 60,
        label: () => translator(ctx, en)('title'),
        locale: NS,
      }, () => h(Boundary, null, h(Panel, {
        store,
        ctx,
        embedded: true,
        onClose: () => {},
      }))));

      // The bundle's own page on the Plugins screen renders a row's config
      // area, keyed by `<package name>#<row id>`. Best effort: the Settings
      // page and the chip already cover the same panel.
      injectSeat(ctx, 'plugins.row.config', () => ctx.slots.register(
        { name: 'plugins.row.config', key: 'dsh-multi-key#dsh-multi-key', locale: NS },
        ({ view } = {}) => view === 'summary' ? h('span', null, translator(ctx, en)('subtitle')) : h(Boundary, null, h(Panel, {
          store,
          ctx,
          embedded: true,
          // This surface already shows the plugin's title and description.
          hideTitle: true,
          onClose: () => {},
        })),
      ));

      // Debug seam. A browser-loaded bundle exports nothing, so `apply` is the
      // only entry point and the components are unreachable from a test. The
      // published key-rotation plugin solves this the same way — a namespaced
      // global. It is inert in production: nothing reads it, and the
      // components are pure functions of their props. Published here rather
      // than while the factory runs, so materializing the module stays free of
      // side effects.
      //
      // A test that needs deterministic hook state should call the bundle's
      // factory again with its own React stub: the factory is the seam, and the
      // components it returns close over whatever React it was given.
      guardedEffect(ctx, 'internals', () => {
        if (typeof globalThis === 'undefined') return () => {};
        const internals = {
          Panel, PoolCard, KeyCard, PoolPolicy, PolicySection, FallbackSection, AddPool,
          StatusChip, StatusPopover, parseKeyBlock, translate, focusPoolOf, currentModelFor,
        };
        globalThis.__dshMultiKeyClientInternals = internals;
        return () => {
          if (globalThis.__dshMultiKeyClientInternals === internals) {
            delete globalThis.__dshMultiKeyClientInternals;
          }
        };
      });
    }

    function bestEffort(fn) {
      try {
        fn();
      } catch {
        // never let diagnostics break activation
      }
    }

    return {
      name: 'dsh-multi-key',
      inject: ['slots', 'locale'],
      apply,
    };
  },
});
