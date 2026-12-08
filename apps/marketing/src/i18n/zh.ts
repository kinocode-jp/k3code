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
      "紧跟最新 T3 Code 的开源分支，新增最多 8 窗格分屏、常驻 Bot 记忆、一键迁移 T3 设置以及完全透明干净的本地安全架构。",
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
      "持续跟进上游 T3 Code 更新，并针对多代理并行开发场景打造原生分屏工作区与自动化 Bot。",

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
      "支持会话中途切换模型、交接任务与自动故障转移",
      "完整支持任意 ACP 协议代理",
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
      "按线程隔离 Git worktree，安全并行开发",
      "推送前行内审查 diff，随时回退至检查点",
      "PR 合并或关闭时自动将线程标记为已处理",
      "支持多仓库项目与现有 GitHub 认证",
    ],

    openTitle: "代码完全透明，自由构建与分支。",
    openPoints: [
      { lead: "每处改动皆可审计。", rest: "随时在 GitHub 对比上游 T3 Code 的差异。" },
      { lead: "默认日语且支持多语言。", rest: "支持中文、日语、英语等 9 种语言随时切换。" },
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
