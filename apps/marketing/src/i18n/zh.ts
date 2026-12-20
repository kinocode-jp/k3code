import type { Messages } from "./en";

export const zh: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code 是由 Kinocode 维护、基于 T3 Code 的开源分支。紧跟最新 T3 Code，提供多窗格分屏、带记忆的常驻 Bot、一键迁移 T3 设置及完全干净的安全架构。",
    socialImageAlt:
      "K3 Code：兼容 T3 Code 的开源编程代理界面，支持 Bot、多窗格分屏和一键迁移 T3 Code 设置。",
    homeLabel: "K3 Code 首页",
    navFeatures: "特色功能",
    navMigration: "T3 迁移",
    navSecurity: "安全性",
    download: "下载",
    starsLabel: "在 GitHub 上为 K3 Code 点星（{stars} 星）",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "语言",
    mitLicensed: "MIT 许可",
    basedOnT3: "基于 T3 Code（MIT）的 Kinocode 分支 · 与 T3 Tools Inc. 无隶属关系",
    upstreamLink: "上游 T3 Code",
    shareOnX: "分享到 X",
    shareText: "K3 Code: 紧跟最新 T3 Code 的开源分支，支持 8 窗格分屏、常驻 Bot 与一键迁移。",
    keywords:
      "K3 Code, T3 Code 分支, 编程代理 UI, Claude Code GUI, Codex GUI, 多窗格分屏, 常驻 Bot, MIT 开源",
  },
  home: {
    title: "K3 Code | 兼容 T3 Code 的多窗格与 Bot 编程代理界面",
    description:
      "紧跟最新 T3 Code（v0.1.15）的开源分支，新增最多 8 窗格分屏、常驻 Bot 记忆、K3 Connect 端到端远程连接、External Code MCP 与 stdio Hub、预算上限和两阶段代码审查。",
    forkBadge: "兼容最新 T3 Code · MIT 开源 · 多语言支持",
    heroTitle: ["紧跟最新 T3 Code，", "融合常驻 Bot 与分屏的", "新一代代理界面。"],
    heroSub:
      "K3 Code 是由 Kinocode 维护的 T3 Code 开源分支。在持续同步上游 T3 Code 的同时，新增多窗格分屏工作区、带长期记忆的 Bot、一键迁移 T3 设置以及完全干净透明的安全设计。",
    downloadForMac: "下载 macOS 版",
    downloadForWindows: "下载 Windows 版",
    downloadForLinux: "下载 Linux 版",
    downloadForAndroid: "下载 Android 版",
    downloadDefault: "下载 K3 Code",
    otherPlatforms: "查看全部平台",
    sourceLink: "在 GitHub 查看源码",
    forkNotice:
      "K3 Code 是基于 {t3}（MIT 许可）由 Kinocode 维护的独立开源分支（与 T3 Tools Inc. 无关联）。",
    screenshotAlt: "在一个高速界面中同时运行多个编程代理的 K3 Code 桌面应用",

    exclusiveEyebrow: "K3 Code 专属扩展",
    exclusiveTitle: "保留最新 T3 Code 全部能力，叠加面向并行开发的独家功能。",
    exclusiveSub:
      "持续同步上游 T3 Code（v0.1.15+），打造原生分屏工作区、常驻 Bot、K3 Connect 远程访问、External Code MCP 与费用/代码审查保护。",

    panesBadge: "桌面端 / Web",
    panesTitle: "多窗格分屏工作区",
    panesBody:
      "无需频繁切换标签页，在同一画面中并行查看多个代理、Bot、差异对比与终端。像 VS Code 或 tmux 一样自由嵌套分割。",
    panesPoints: [
      "最多支持 8 个水平/垂直嵌套分屏窗格",
      "支持拖拽分割、互换与调整大小，侧边栏 Alt+点击快速分屏打开",
      "每个窗格拥有独立的焦点、快捷键、终端与内置预览",
    ],
    panesVisualActive: "运行中",
    panesVisualBot: "Bot",
    panesVisualDiff: "差异与终端",

    botsBadge: "桌面端 / Web / 移动端",
    botsTitle: "具备目标与记忆的常驻 Bot",
    botsBody:
      "为 PR 审查、日报汇总等任务创建拥有独立目录与长期记忆的常驻代理。支持定时调度与 Webhook 触发，并可在手机端随时管理。",
    botsPoints: [
      "每个 Bot 拥有独立 SOUL.md / MEMORY.md，支持回溯最近 20 个记忆版本",
      "内置常用模板（PR 审查、日报等），支持定时任务与 Webhook",
      "桌面端与移动端均可创建、配置并按 Bot 单独开关完成通知",
    ],
    botsVisualMemory: "记忆文件",
    botsVisualHistory: "已保存 20 个版本",
    botsVisualSchedule: "每 4 小时 · Webhook",

    connectBadge: "桌面端 / Web / 移动端",
    connectTitle: "K3 Connect：端到端加密远程访问与公开 /mcp",
    connectBody:
      "随时从手机或浏览器安全连接家中电脑与 VPS。支持 Kinocode Cloud 一键登录或自托管 k3-relay（无需账号），常规操作、对话、通知与访客分享全程端到端加密。",
    connectPoints: [
      "双模式同等体验：Kinocode Cloud（登录即用）或自托管 k3-relay（免账号）",
      "无头 VPS 无人值守注册（k3 connect --for <accountId>）：8 位确认码安全批准，服务器不存凭据",
      "移动端 E2E 实时活动通知、浏览器 E2E 访客链接，以及默认关闭且零日志的 Webhook 与 OAuth 2.1 /mcp 入口",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "端到端加密 · 不保存邮箱等个人资料",
    connectVisualCloudTitle: "Kinocode Cloud（推荐）",
    connectVisualCloudDesc: "登录后自动关联 PC、手机与 VPS",
    connectVisualSelfHostTitle: "自托管（k3-relay）",
    connectVisualSelfHostDesc: "填入自建中继 URL · 无需账号",
    connectVisualTags: ["k3 connect --for", "实时状态通知", "访客分享", "公开 /mcp (OAuth 2.1)"],

    mcpBadge: "外部代理与费用/质量防护",
    mcpTitle: "External Code MCP、消费上限与两阶段审查",
    mcpBody:
      "让 Gemini Web、ChatGPT 或 CLI 代理通过 OAuth 2.1 安全读取、搜索并带自动回滚地修改项目；同时提供消费限额、辅助小模型分流和两阶段对抗审查。",
    mcpPoints: [
      "External Code MCP（ext_*）与本地 stdio MCP Hub：4 级权限（Off / Read-only / Standard / Power）与一键暂停写入",
      "会话/每日/每月消费限额（支持 +25% 延长）、辅助小模型分流及手动/自动故障转移",
      "两阶段对抗代码审查（t3_code_review）、Diff 块级回退、符号/仓库映射、共享草稿本及子 worktree 合并 MCP",
    ],
    mcpVisualTitle: "External Code MCP 与安全护栏",
    mcpVisualProfile: "权限模式：Standard（验证失败自动回滚）",
    mcpVisualCap: "消费上限：$25/日 · 辅助模型已启用",
    mcpVisualGuard: "一键暂停写入 · 自动脱敏敏感信息",

    migrationEyebrow: "零门槛切换",
    migrationTitle: "一键从 T3 Code 安全迁移全部设置。",
    migrationBody:
      "已经在用 T3 Code？K3 Code 将数据独立保存在 ~/.k3code，绝不写入 ~/.t3。只需点击一次按钮即可迁移设置、模型配置与会话历史，两个应用安全共存。",
    migrationPoints: [
      "只读导入：绝不修改 ~/.t3，与 T3 Code 安全共存",
      "替换本地数据前自动创建 .before-import 备份",
      "进行中的线程与定时任务以暂停状态导入，避免重复执行",
      "首次启动或随时在「设置 → 通用」中一键执行",
    ],
    migrationCardTitle: "从 T3 Code 导入",
    migrationCardBadge: "只读模式 · ~/.t3 保持原样",
    migrationItems: [
      { label: "设置与键盘快捷键", detail: "主题、偏好设置与按键绑定" },
      { label: "提供商配置", detail: "已配置的代理与默认选项" },
      { label: "会话与历史记录", detail: "全部线程及附件" },
      { label: "内置浏览器登录态", detail: "导入配置文件（Windows）" },
    ],
    migrationCardButton: "从 T3 Code 导入",

    securityEyebrow: "干净且可验证",
    securityTitle: "从源码到运行时，安全彻底干净。",
    securityBody:
      "无隐藏遥测、无 Token 转售、无黑盒行为。K3 Code 以 MIT 许可完全开源，任何人都可以直接在 GitHub 上审计与上游 T3 Code 的全部差异。",
    securityPillars: [
      {
        title: "100% 开源（MIT）",
        body: "全部代码公开在 GitHub，可逐条提交审计与上游 T3 Code 的差异。",
      },
      {
        title: "零遥测、无广告软件",
        body: "纯本地运行，无隐藏追踪、无分析上报、无未经授权的网络通信。",
      },
      {
        title: "数据完全隔离（~/.k3code）",
        body: "与 T3 Code 的 ~/.t3 完全隔离，绝不触碰原有环境与凭据。",
      },
      {
        title: "持续同步最新 T3 Code",
        body: "定期合并上游 T3 Code 的功能改进与安全修复，始终保持最新防护。",
      },
    ],

    harnessTitle: "直接使用你自己的订阅",
    harnessBody:
      "K3 Code 不转售 Token。直接使用你已有的账号连接 Claude Code、Codex、Antigravity、OpenCode、Cursor、Grok、Kiro、Pi、OpenAI 兼容 API 及任意 ACP 代理。",
    googleSignIn: "使用 Google 登录",
    harnessPoints: [
      "无 Token 加价，无额外额度限制",
      "支持会话/每日/每月消费限额与轻量任务辅助小模型",
      "会话中途切换模型、手动/自动故障转移与完整 ACP 支持",
    ],

    gitVisualLabel: "K3 Code Git 工作流示意图：审查差异、提交并推送更改、创建 Pull Request。",
    prReady: "就绪",
    prCommits: "3 次提交",
    viewDiff: "查看差异",
    openPullRequest: "创建 Pull Request",
    commitPush: "提交并推送",
    gitTitle: "独立 Worktree 与一键提交 PR。",
    gitBody:
      "每个线程运行在独立的 Git worktree 中，多代理并行互不冲突。支持行内差异审查、检查点回退，并在界面中一键完成提交、推送与合并。",
    gitPoints: [
      "按线程隔离 Git worktree，支持子 worktree 合并清理 MCP",
      "两阶段对抗代码审查（t3_code_review）与块级 Diff 回退",
      "PR 合并或关闭时自动将线程标记为已处理",
      "支持线程共享草稿本、多仓库项目与现有 GitHub 认证",
    ],

    openTitle: "代码完全透明，自由构建与分支。",
    openPoints: [
      { lead: "每处改动皆可审计。", rest: "随时在 GitHub 对比上游 T3 Code 的差异。" },
      { lead: "默认日语且支持多语言。", rest: "支持中文、日语、英语等 10 种以上语言随时切换。" },
      { lead: "支持从源码构建。", rest: "克隆仓库即可本地运行或按需二次开发。" },
    ],
    stars: "{stars} 星",
    forkOnGithub: "查看 GitHub 仓库",
    browseUpstream: "查看上游 T3 Code",

    faqEyebrow: "常见问题",
    faqTitle: "使用前常见问题解答",
    faqItems: [
      {
        q: "K3 Code 与原版 T3 Code 有什么区别？",
        a: "K3 Code 持续同步最新 T3 Code（MIT），并由 Kinocode 增加了最多 8 窗格分屏、带 SOUL.md/MEMORY.md（20 版本历史）的常驻 Bot、一键迁移 T3 设置以及多语言支持。",
      },
      {
        q: "从 T3 Code 迁移会影响原来的 T3 Code 数据吗？",
        a: "不会。K3 Code 数据独立保存在 ~/.k3code，对 ~/.t3 仅作只读访问，两个应用可安全共存。",
      },
      {
        q: "K3 Code 在安全性上是否干净透明？",
        a: "是的。K3 Code 100% MIT 开源，无隐藏遥测、无广告软件、无 Token 转售，所有与上游的差异均可直接在 GitHub 审计。",
      },
      {
        q: "不注册 Kinocode 账号也能自托管 K3 Connect 吗？",
        a: "可以。K3 Connect 提供 Kinocode Cloud（登录即连）与自托管 k3-relay（Docker，无需账号）两种同等选择，常规会话、操作、通知与访客链接均端到端加密。",
      },
      {
        q: "如何确保外部 MCP 与 AI 消费安全可控？",
        a: "公开 /mcp 入口默认关闭、零请求日志且强制 OAuth 2.1；可在工具设置中切换 4 级权限、限制可见项目/stdio 服务器或一键暂停写入，并配合会话/日/月消费上限。",
      },
      {
        q: "K3 Code 是免费的吗？",
        a: "完全免费且基于 MIT 许可。直接使用你已有的 Claude Code、Codex、Cursor、OpenCode、Grok 或 Antigravity 账号即可。",
      },
    ],

    ctaTitle: "准备好升级你的 T3 Code 体验了吗？",
    ctaSub: "免费下载开源的 K3 Code，一键导入现有 T3 Code 设置，立即体验 Bot 与多窗格分屏。",
  },
  download: {
    title: "下载 K3 Code（macOS、Windows、Linux）| K3 Code",
    description:
      "直接下载适用于 macOS、Windows 和 Linux 的 K3 Code 桌面应用。基于 T3 Code 的 MIT 开源分支。",
    breadcrumb: "下载",
    heading: "下载 K3 Code",
    channelLabel: "发布通道",
    stable: "稳定版",
    nightly: "Nightly",
    intelNote: "使用 Intel Mac？{link}。",
    intelLink: "下载 x64 版本",
    armNote: "使用 ARM 设备？下载 arm64 {deb} 或 {appimage}。",
    linuxNote: "请直接运行 AppImage 文件，以便在应用内更新。",
    sourceTitle: "从源码构建",
    sourceNote: "你也可以直接从 GitHub 获取源码并在本地构建运行：",
    migrationHint:
      "已有 T3 Code？启动 K3 Code 后点击「从 T3 Code 导入」，即可在不修改 ~/.t3 的前提下安全迁移设置与历史。",
    allBuilds: "所有版本与校验文件均发布于 {link}",
    releasesPage: "GitHub Releases 页面",
    builtAgo: "构建于 {age}",
    releasesFallback: "GitHub Releases",
  },
};
