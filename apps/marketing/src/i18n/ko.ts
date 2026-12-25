import type { Messages } from "./en";

export const ko: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code는 Kinocode가 개발하는 오픈소스 코딩 에이전트 워크스페이스입니다. 최대 8분할 패널, 상주 Bot 및 외부 봇 통합, E2E 원격 접속(K3 Connect), 내장 K3 Agent를 제공합니다.",
    socialImageAlt:
      "K3 Code: 멀티 패널 분할, 상주 Bot, E2E 원격 접속을 갖춘 오픈소스 코딩 에이전트 UI.",
    homeLabel: "K3 Code 홈",
    navFeatures: "고유 기능",
    navMigration: "T3 마이그레이션",
    navSecurity: "보안",
    download: "다운로드",
    starsLabel: "GitHub에서 K3 Code에 스타 주기 ({stars} 스타)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "언어",
    mitLicensed: "MIT 라이선스",
    basedOnT3: "T3 Code(MIT) 기반 Kinocode 포크 · T3 Tools Inc.와 제휴 관계가 아닙니다",
    upstreamLink: "원본 T3 Code",
    shareOnX: "X에 공유",
    shareText:
      "K3 Code: 최대 8분할 패널, 기억을 가진 상주 Bot, 외부 봇 통합, E2E 원격 접속을 제공하는 오픈소스 코딩 에이전트 UI.",
    keywords:
      "K3 Code, T3 Code 포크, 코딩 에이전트 UI, Claude Code GUI, Codex GUI, 멀티 페인 분할, 상주 Bot, MIT 오픈소스",
  },
  home: {
    title: "K3 Code | 멀티 에이전트 병렬 · Bot · 원격 접속 오픈소스 워크스페이스",
    description:
      "최대 8분할 패널, 상주 및 외부 Bot, K3 Connect E2E 원격 접속, 내장 K3 Agent, External Code MCP, 비용 상한 관리를 갖춘 오픈소스 코딩 에이전트 워크스페이스.",
    forkBadge: "MIT 오픈소스 · 무료 · Desktop · Mobile · Web",
    heroTitle: [
      "여러 에이전트와 Bot을,",
      "하나의 화면에서 병렬 실행.",
      "오픈소스 개발 워크스페이스.",
    ],
    heroSub:
      "K3 Code는 Kinocode가 개발하는 오픈소스 코딩 에이전트 UI입니다. 최대 8분할 워크스페이스, 상주 Bot과 외부 봇 통합, E2E K3 Connect 원격 접속, 로그인만으로 바로 쓰는 K3 Agent를 하나로 담았습니다.",
    downloadForMac: "macOS용 다운로드",
    downloadForWindows: "Windows용 다운로드",
    downloadForLinux: "Linux용 다운로드",
    downloadForAndroid: "Android용 다운로드",
    downloadDefault: "K3 Code 다운로드",
    otherPlatforms: "모든 플랫폼 보기",
    sourceLink: "GitHub에서 소스 보기",
    forkNotice:
      "K3 Code는 {t3}(MIT 라이선스)를 기반으로 Kinocode가 유지보수하는 독립 포크입니다(T3 Tools Inc.와 무관).",
    screenshotAlt: "하나의 빠른 화면에서 여러 코딩 에이전트를 실행하는 K3 Code 데스크톱 앱",

    exclusiveEyebrow: "핵심 기능",
    exclusiveTitle: "병렬 개발부터 원격 제어까지, 하나의 화면에서.",
    exclusiveSub:
      "최대 8분할 패널, 장기 기억과 자동화를 갖춘 상주 Bot, E2E 암호화 K3 Connect, External Code MCP와 비용 상한 가드레일을 기본 제공합니다.",

    panesBadge: "데스크톱 / Web",
    panesTitle: "멀티 페인 분할 워크스페이스",
    panesBody:
      "탭을 전환하지 않고 여러 에이전트, Bot, diff, 터미널을 한 화면에 나란히 배치하세요. VS Code나 tmux처럼 가로/세로 중첩 분할이 가능합니다.",
    panesPoints: [
      "최대 8개 페인의 가로/세로 중첩 분할 지원",
      "드래그 앤 드롭으로 분할·교체·크기 조절, 사이드바에서 Alt+클릭으로 즉시 열기",
      "페인별 독립된 포커스, 단축키, 터미널, 내장 프리뷰",
    ],
    panesVisualActive: "실행 중",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff & 터미널",

    botsBadge: "데스크톱 / Web / 모바일",
    botsTitle: "목적과 기억을 가진 상주 Bot",
    botsBody:
      "PR 리뷰어나 일일 리포트 등 전용 홈 폴더와 장기 기억을 가진 상주 에이전트를 만드세요. 정기 스케줄과 Webhook으로 자동 실행하고 모바일에서도 관리할 수 있습니다.",
    botsPoints: [
      "Bot별 SOUL.md / MEMORY.md 관리 (최근 20개 버전 이력 복원 지원)",
      "템플릿으로 빠른 생성, 정기 스케줄 및 Webhook 트리거 지원",
      "데스크톱과 모바일 모두에서 생성·설정 및 Bot별 완료 알림 ON/OFF 가능",
    ],
    botsVisualMemory: "기억 파일",
    botsVisualHistory: "20개 버전 보관",
    botsVisualSchedule: "4시간마다 · Webhook",

    connectBadge: "데스크톱 / Web / 모바일",
    connectTitle: "K3 Connect: E2E 원격 접속 및 공개 /mcp",
    connectBody:
      "집 PC나 VPS의 K3 Code에 모바일·웹으로 안전하게 연결하세요. Kinocode Cloud(간편 로그인) 또는 자체 호스팅 k3-relay(계정 불필요)를 선택할 수 있으며 모든 대화·조작·알림·게스트 링크는 E2E 암호화됩니다.",
    connectPoints: [
      "동등한 두 가지 선택: Kinocode Cloud(원클릭 로그인) 또는 셀프 호스팅 k3-relay(계정 불필요)",
      "무인 VPS 호스트 등록(k3 connect --for <accountId>): 서버에 인증 정보를 남기지 않고 8자리 확인 코드로 승인",
      "모바일 E2E 실시간 작업 상태 알림, 브라우저 E2E 게스트 공유, 기본 비활성 공개 Webhook & OAuth 2.1 외부 /mcp(로그 미저장)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "완전 E2E 암호화 · 개인정보 미저장",
    connectVisualCloudTitle: "Kinocode Cloud (추천)",
    connectVisualCloudDesc: "로그인만으로 PC·모바일·VPS 자동 연결",
    connectVisualSelfHostTitle: "셀프 호스팅 (k3-relay)",
    connectVisualSelfHostDesc: "자체 릴레이 URL 지정 · 계정 불필요",
    connectVisualTags: [
      "k3 connect --for",
      "작업 상태 알림",
      "게스트 공유",
      "공개 /mcp (OAuth 2.1)",
    ],

    mcpBadge: "외부 에이전트 & 비용/품질 가드",
    mcpTitle: "External Code MCP·비용 상한·2단계 코드 리뷰",
    mcpBody:
      "Gemini Web, ChatGPT, Claude Code 등 외부 클라이언트가 OAuth 2.1을 통해 안전하게 코드를 읽고 자동 롤백이 포함된 패치를 실행하며, 비용 상한과 보조 모델, 2단계 검증 리뷰로 품질을 지킵니다.",
    mcpPoints: [
      "External Code MCP(ext_*) 및 로컬 stdio MCP Hub: 4단계 프로필(Off / Read-only / Standard / Power)과 즉시 쓰기 일시정지",
      "세션/일일/월별 비용 상한(+25% 연장 지원), 경량 작업용 보조 모델 분리, 수동/자동 프로바이더 폴백",
      "검증된 지적만 반환하는 2단계 대립 코드 리뷰(t3_code_review), 헝크 단위 되돌리기, 공유 스크래치패드, 하위 worktree 병합 MCP",
    ],
    mcpVisualTitle: "External Code MCP & 가드레일",
    mcpVisualProfile: "프로필: Standard (검증 실패 시 자동 롤백)",
    mcpVisualCap: "비용 상한: $25/일 · 보조 모델 라우팅 활성",
    mcpVisualGuard: "Writes paused 즉시 차단 · 시크릿 마스킹 ON",

    migrationEyebrow: "원클릭 마이그레이션",
    migrationTitle: "버튼 하나로 T3 Code 설정을 그대로 이전.",
    migrationBody:
      "이미 T3 Code를 쓰고 계신가요? K3 Code는 ~/.k3code에 데이터를 분리 저장하며 ~/.t3에는 절대 쓰지 않습니다. 버튼 한 번으로 안전하게 가져오세요.",
    migrationPoints: [
      "읽기 전용 가져오기: ~/.t3를 변경하지 않아 두 앱이 안전하게 공존",
      "로컬 데이터 교체 전 .before-import 자동 백업 생성",
      "진행 중 스레드와 스케줄 작업은 중복 실행 방지를 위해 일시정지 상태로 이전",
      "최초 실행 또는 '설정 → 일반'에서 언제든 실행 가능",
    ],
    migrationCardTitle: "T3 Code에서 가져오기",
    migrationCardBadge: "읽기 전용 · ~/.t3 무변경",
    migrationItems: [
      { label: "설정 및 키보드 단축키", detail: "테마, 환경설정, 키 바인딩" },
      { label: "프로바이더 설정", detail: "구성된 하네스 및 기본값" },
      { label: "세션 및 기록", detail: "모든 스레드와 첨부 파일" },
      { label: "앱 내 브라우저 로그인", detail: "프로필 가져오기 (Windows)" },
    ],
    migrationCardButton: "T3 Code에서 가져오기",

    securityEyebrow: "깨끗하고 검증 가능한 보안",
    securityTitle: "소스부터 실행까지, 완전히 깨끗합니다.",
    securityBody:
      "숨겨진 텔레메트리, 무단 통신, 토큰 재판매가 전혀 없습니다. MIT 라이선스로 모든 소스가 공개되어 있어 원본 T3 Code와의 차이를 누구나 검증할 수 있습니다.",
    securityPillars: [
      {
        title: "100% 오픈소스 (MIT)",
        body: "모든 소스 코드를 GitHub에 공개합니다. 원본 T3 Code와의 변경 사항을 커밋 단위로 확인하세요.",
      },
      {
        title: "텔레메트리·애드웨어 제로",
        body: "숨겨진 추적이나 외부 전송 없이 로컬에서 안전하게 동작합니다.",
      },
      {
        title: "데이터 완전 분리 (~/.k3code)",
        body: "~/.t3와 완전히 분리 저장되어 기존 환경과 인증 정보를 건드리지 않습니다.",
      },
      {
        title: "E2E 암호화 및 쓰기 보호",
        body: "K3 Connect의 대화, 조작, 알림은 모두 종단간 암호화되며, 외부 MCP는 기본 비활성화 상태로 권한 프로필과 즉시 쓰기 중지를 지원합니다.",
      },
    ],

    harnessTitle: "기존 구독을 그대로 연결",
    harnessBody:
      "K3 Code는 토큰을 재판매하지 않습니다. 이미 사용 중인 계정으로 Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, OpenAI 호환 API 및 모든 ACP 에이전트를 연결하세요.",
    googleSignIn: "Google로 로그인",
    harnessPoints: [
      "토큰 재판매 없음, 별도 사용량 제한 없음",
      "세션/일일/월별 비용 상한(Spend Limits) 및 보조 소형 모델 라우팅",
      "스레드 중간 모델 전환·수동/자동 폴백·ACP 에이전트 지원",
    ],

    gitVisualLabel: "K3 Code Git 워크플로 그림: diff 검토, 커밋 및 푸시, Pull Request 생성.",
    prReady: "준비됨",
    prCommits: "3개 커밋",
    viewDiff: "diff 보기",
    openPullRequest: "Pull Request 열기",
    commitPush: "커밋 & 푸시",
    gitTitle: "독립 워크트리와 원클릭 PR 생성.",
    gitBody:
      "각 스레드가 독립된 Git worktree에서 실행되어 충돌이 없습니다. 인라인 diff 검토, 체크포인트 되돌리기, 커밋·푸시·PR 병합을 UI에서 바로 처리하세요.",
    gitPoints: [
      "스레드별 Git worktree 및 하위 worktree 병합 MCP로 안전한 병렬 작업",
      "2단계 대립 코드 리뷰(t3_code_review) 및 Diff 헝크 단위 되돌리기",
      "PR 병합/종료 시 스레드 자동 완료(Settle)",
      "스레드 공유 스크래치패드·멀티 레포·기존 GitHub 인증 지원",
    ],

    openTitle: "투명한 코드. 직접 빌드하고 포크하세요.",
    openPoints: [
      {
        lead: "모든 변경 사항 검증 가능.",
        rest: "GitHub에서 원본 T3 Code와의 차이를 직접 확인하세요.",
      },
      {
        lead: "일본어 기본 및 다국어 지원.",
        rest: "한국어, 일본어, 영어 등 10개 이상의 언어를 언제든 전환할 수 있습니다.",
      },
      {
        lead: "소스에서 직접 빌드.",
        rest: "저장소를 클론해 로컬에서 실행하거나 자유롭게 커스터마이즈하세요.",
      },
    ],
    stars: "{stars} 스타",
    forkOnGithub: "GitHub에서 보기",
    browseUpstream: "원본 T3 Code",

    faqEyebrow: "자주 묻는 질문",
    faqTitle: "도입 전 자주 묻는 질문",
    faqItems: [
      {
        q: "K3 Code와 원본 T3 Code의 차이점은 무엇인가요?",
        a: "K3 Code는 최신 T3 Code(MIT)를 지속적으로 반영하면서 최대 8페인 분할, SOUL.md/MEMORY.md(20개 버전 복원) 상주 Bot, 원클릭 T3 마이그레이션을 추가한 포크입니다.",
      },
      {
        q: "T3 Code에서 가져오면 기존 T3 Code 데이터가 변경되나요?",
        a: "아니요. K3 Code는 ~/.k3code에 데이터를 분리 저장하며 ~/.t3는 읽기 전용으로만 접근합니다. 두 앱이 안전하게 공존합니다.",
      },
      {
        q: "보안상 완전히 깨끗한가요?",
        a: "네. 100% MIT 오픈소스이며 숨겨진 텔레메트리, 애드웨어, 토큰 재판매가 전혀 없습니다. GitHub에서 원본 T3 Code와의 차이를 직접 검증할 수 있습니다.",
      },
      {
        q: "Kinocode 계정 없이 K3 Connect를 셀프 호스팅할 수 있나요?",
        a: "네. K3 Connect는 Kinocode Cloud(간편 로그인)와 셀프 호스팅 k3-relay(Docker, 계정 불필요) 중 선택할 수 있으며, 일반 조작·대화·알림·게스트 공유는 모두 종단간 암호화(E2E)됩니다.",
      },
      {
        q: "외부 MCP 접근과 AI 비용을 어떻게 안전하게 통제하나요?",
        a: "공개 /mcp 입구는 기본 꺼짐 상태이며 릴레이 로그를 저장하지 않고 OAuth 2.1이 필수입니다. 설정에서 4단계 권한(Off~Power), 프로젝트/stdio 서버 제한, 원클릭 쓰기 일시정지를 제어할 수 있고 Spend Limits로 예산을 강제합니다.",
      },
      {
        q: "무료로 사용할 수 있나요?",
        a: "네, K3 Code는 완전 무료이며 MIT 라이선스입니다. 기존에 사용 중인 Claude Code, Codex, OpenCode, Grok Build, Antigravity 계정을 그대로 연결하세요.",
      },
    ],

    ctaTitle: "여러 에이전트와 함께 더 자유롭게 개발하세요.",
    ctaSub:
      "무료 오픈소스 K3 Code를 다운로드해 멀티 패널 병렬 실행, 상주 Bot, K3 Connect를 바로 시작하세요.",
  },
  download: {
    title: "K3 Code 다운로드 (macOS, Windows, Linux) | K3 Code",
    description:
      "macOS, Windows, Linux용 K3 Code 데스크톱 앱을 바로 다운로드하세요. MIT 라이선스 오픈소스 코딩 에이전트 UI.",
    breadcrumb: "다운로드",
    heading: "K3 Code 다운로드",
    channelLabel: "릴리스 채널",
    stable: "안정판",
    nightly: "Nightly",
    intelNote: "Intel Mac을 사용 중이신가요? {link}.",
    intelLink: "x64 빌드 다운로드",
    armNote: "ARM 환경인가요? arm64 {deb} 또는 {appimage}를 다운로드하세요.",
    linuxNote: "앱 내 업데이트를 사용하려면 AppImage를 압축 해제하지 않고 실행하세요.",
    sourceTitle: "소스에서 빌드",
    sourceNote: "GitHub에서 소스를 직접 확인하고 빌드할 수도 있습니다:",
    migrationHint:
      "T3 Code 사용자이신가요? K3 Code 실행 후 'T3 Code에서 가져오기'를 누르면 ~/.t3를 건드리지 않고 안전하게 이전됩니다.",
    allBuilds: "모든 빌드와 체크섬은 {link}에서 확인할 수 있습니다",
    releasesPage: "GitHub Releases 페이지",
    builtAgo: "{age} 빌드됨",
    releasesFallback: "GitHub Releases",
  },
};
