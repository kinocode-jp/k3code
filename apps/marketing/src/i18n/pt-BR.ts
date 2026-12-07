import type { Messages } from "./en";

export const ptBR: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code é um fork de código aberto do T3 Code mantido pela Kinocode. Acompanha a versão mais recente do T3 Code com painéis divididos, Bots com memória, migração em 1 clique e segurança limpa.",
    socialImageAlt:
      "K3 Code: interface open source compatível com T3 Code com Bots, painéis divididos e migração em 1 clique.",
    homeLabel: "Início do K3 Code",
    navFeatures: "Recursos",
    navMigration: "Migração T3",
    navSecurity: "Segurança",
    download: "Download",
    starsLabel: "Dar estrela ao K3 Code no GitHub ({stars} estrelas)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Idioma",
    mitLicensed: "Licença MIT",
    basedOnT3: "Fork do T3 Code (MIT) · Mantido pela Kinocode · Sem afiliação com a T3 Tools Inc.",
    upstreamLink: "T3 Code original",
    shareOnX: "Compartilhar no X",
    shareText:
      "K3 Code: Fork open source compatível com T3 Code com 8 painéis divididos, Bots com memória e migração em 1 clique.",
    keywords:
      "K3 Code, fork T3 Code, interface agentes IA, Claude Code GUI, Codex GUI, painéis divididos, Bots IA, MIT",
  },
  home: {
    title: "K3 Code | Interface compatível com T3 Code com Bots e painéis divididos",
    description:
      "Fork open source do T3 Code alinhado à versão mais recente, adicionando painéis divididos, Bots persistentes, migração em 1 clique e segurança limpa.",
    forkBadge: "Fork compatível com T3 Code · Open Source MIT",
    heroTitle: ["Baseado no T3 Code mais recente.", "Aprimorado com Bots", "e painéis divididos."],
    heroSub:
      "K3 Code é um fork limpo e open source do T3 Code mantido pela Kinocode. Acompanhe o T3 Code oficial com workspaces multipainel, Bots com memória e migração em 1 clique.",
    downloadForMac: "Baixar para macOS",
    downloadForWindows: "Baixar para Windows",
    downloadForLinux: "Baixar para Linux",
    downloadForAndroid: "Baixar para Android",
    downloadDefault: "Baixar K3 Code",
    otherPlatforms: "Todas as plataformas",
    sourceLink: "Ver código no GitHub",
    forkNotice:
      "K3 Code é um fork independente sob licença MIT do {t3}, mantido pela Kinocode (sem vínculo com a T3 Tools Inc.).",
    screenshotAlt: "K3 Code executando vários agentes de código em uma interface rápida",

    exclusiveEyebrow: "Exclusivos do K3 Code",
    exclusiveTitle: "Tudo do T3 Code mais recente, com recursos extras para trabalho paralelo.",
    exclusiveSub:
      "Acompanhamos continuamente o T3 Code upstream e adicionamos recursos de workspace e automação para múltiplos agentes.",

    panesBadge: "Desktop e Web",
    panesTitle: "Workspace com múltiplos painéis",
    panesBody:
      "Execute vários agentes, Bots, diffs e terminais lado a lado sem trocar de aba. Divida até 8 painéis na horizontal e vertical.",
    panesPoints: [
      "Até 8 painéis aninhados na horizontal e vertical",
      "Arraste e solte para dividir ou redimensionar; Alt+clique na barra lateral",
      "Foco, atalhos, terminal e preview independentes por painel",
    ],
    panesVisualActive: "Ativo",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff e Terminal",

    botsBadge: "Desktop, Web e Mobile",
    botsTitle: "Bots persistentes com memória",
    botsBody:
      "Crie agentes dedicados com papel, pasta própria e memória contínua. Agende execuções ou acione via Webhooks: inclusive pelo celular.",
    botsPoints: [
      "SOUL.md e MEMORY.md por Bot com restauração de 20 versões",
      "Modelos prontos (revisor de PR, relatório diário), agendamentos e Webhooks",
      "Crie, configure e controle notificações por Bot no desktop e mobile",
    ],
    botsVisualMemory: "Memória",
    botsVisualHistory: "20 versões salvas",
    botsVisualSchedule: "A cada 4h · Webhook",

    migrationEyebrow: "Troca sem atrito",
    migrationTitle: "Migre do T3 Code com um único botão.",
    migrationBody:
      "Já usa o T3 Code? O K3 Code armazena dados em ~/.k3code e nunca escreve em ~/.t3. Importe configurações, provedores, histórico e logins em um clique.",
    migrationPoints: [
      "Importação somente leitura: ~/.t3 permanece intocado",
      "Backups automáticos .before-import antes de substituir dados",
      "Threads ativas e tarefas agendadas chegam pausadas para evitar duplicidade",
      "Disponível na primeira abertura ou em Configurações → Geral",
    ],
    migrationCardTitle: "Importar do T3 Code",
    migrationCardBadge: "Somente leitura · ~/.t3 intacto",
    migrationItems: [
      { label: "Configurações e atalhos", detail: "Tema, preferências e teclas" },
      { label: "Provedores", detail: "Agentes configurados e padrões" },
      { label: "Sessões e histórico", detail: "Todas as threads e anexos" },
      { label: "Logins do navegador interno", detail: "Perfis importados (Windows)" },
    ],
    migrationCardButton: "Importar do T3 Code",

    securityEyebrow: "Limpo e auditável",
    securityTitle: "Completamente limpo, do código à execução.",
    securityBody:
      "Sem telemetria oculta, sem revenda de tokens e sem caixas-pretas. Todo o código do K3 Code é aberto (MIT) e auditável frente ao T3 Code.",
    securityPillars: [
      {
        title: "100% Open Source (MIT)",
        body: "Todo o código está público no GitHub para auditar cada commit frente ao upstream.",
      },
      {
        title: "Zero telemetria e adware",
        body: "Execução local limpa, sem rastreamento oculto ou envio indevido de dados.",
      },
      {
        title: "Dados isolados (~/.k3code)",
        body: "Totalmente separado de ~/.t3, preservando seu ambiente e credenciais existentes.",
      },
      {
        title: "Atualizado com o T3 Code",
        body: "Recebe continuamente melhorias e correções de segurança do T3 Code oficial.",
      },
    ],

    harnessTitle: "Traga sua própria assinatura",
    harnessBody:
      "O K3 Code não revende tokens. Conecte Claude Code, Codex, Antigravity, OpenCode, Cursor, Grok, Kiro, Pi, APIs compatíveis com OpenAI ou qualquer agente ACP.",
    googleSignIn: "Entrar com Google",
    harnessPoints: [
      "Sem revenda de tokens nem limites artificiais",
      "Troque de modelo no meio da thread com fallback automático",
      "Suporte completo a agentes ACP",
    ],

    gitVisualLabel: "Ilustração do fluxo Git do K3 Code: revisar diff, commitar e abrir PR.",
    prReady: "Pronto",
    prCommits: "3 commits",
    viewDiff: "Ver diff",
    openPullRequest: "Abrir pull request",
    commitPush: "Commit e push",
    gitTitle: "Worktrees isolados e PR em um clique.",
    gitBody:
      "Cada thread roda em seu próprio Git worktree sem conflitos. Revise diffs inline, volte a checkpoints e faça commit, push e merge pela interface.",
    gitPoints: [
      "Worktrees isolados por thread para execução paralela segura",
      "Revisão de diff inline e checkpoints antes do push",
      "Conclusão automática de threads ao mesclar ou fechar PRs",
      "Projetos multi-repo e autenticação GitHub já existente",
    ],

    openTitle: "Código transparente. Compile ou faça fork.",
    openPoints: [
      {
        lead: "Audite cada alteração.",
        rest: "Compare o K3 Code diretamente com o T3 Code no GitHub.",
      },
      { lead: "Japonês principal e multilíngue.", rest: "Alterne entre 9 idiomas quando quiser." },
      { lead: "Compile do código-fonte.", rest: "Clone o repositório e adapte ao seu fluxo." },
    ],
    stars: "{stars} estrelas",
    forkOnGithub: "Ver no GitHub",
    browseUpstream: "T3 Code original",

    faqEyebrow: "FAQ",
    faqTitle: "Perguntas frequentes",
    faqItems: [
      {
        q: "Qual a diferença entre o K3 Code e o T3 Code?",
        a: "O K3 Code acompanha o T3 Code mais recente (MIT) e adiciona até 8 painéis divididos, Bots persistentes com SOUL.md/MEMORY.md (20 versões) e migração em 1 clique do T3 Code.",
      },
      {
        q: "Importar do T3 Code altera minha instalação atual do T3 Code?",
        a: "Não. O K3 Code salva dados em ~/.k3code e lê ~/.t3 em modo somente leitura, permitindo convivência segura.",
      },
      {
        q: "O K3 Code é limpo em termos de segurança?",
        a: "Sim. 100% open source MIT no GitHub, sem telemetria oculta e sem revenda de tokens.",
      },
      {
        q: "O K3 Code é gratuito?",
        a: "Sim, totalmente gratuito sob licença MIT. Basta conectar suas assinaturas atuais de Claude Code, Codex, Cursor, OpenCode, Grok ou Antigravity.",
      },
    ],

    ctaTitle: "Pronto para turbinar seu fluxo no T3 Code?",
    ctaSub:
      "Baixe o K3 Code grátis, importe sua configuração do T3 Code em um clique e use Bots e painéis divididos.",
  },
  download: {
    title: "Baixar K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Baixe o K3 Code diretamente para macOS, Windows ou Linux. Fork open source MIT do T3 Code pela Kinocode.",
    breadcrumb: "Download",
    heading: "Baixar K3 Code",
    channelLabel: "Canal de lançamento",
    stable: "Estável",
    nightly: "Nightly",
    intelNote: "Usando um Mac Intel? {link}.",
    intelLink: "Baixe a versão x64",
    armNote: "Em ARM? Baixe o {deb} ou {appimage} arm64.",
    sourceTitle: "Compilar do código-fonte",
    sourceNote: "Você também pode inspecionar e compilar o K3 Code direto do GitHub:",
    migrationHint:
      'Já usa o T3 Code? Abra o K3 Code e clique em "Importar do T3 Code" para migrar tudo sem tocar em ~/.t3.',
    allBuilds: "Todas as compilações estão na {link}",
    releasesPage: "página de GitHub Releases",
    builtAgo: "Compilado {age}",
    releasesFallback: "GitHub Releases",
  },
};
