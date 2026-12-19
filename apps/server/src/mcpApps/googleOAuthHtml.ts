export type OAuthLocale =
  | "de"
  | "en"
  | "es"
  | "fr"
  | "ja"
  | "ko"
  | "pl"
  | "pt-BR"
  | "ru"
  | "sv"
  | "zh";

export type OAuthCallbackStatus = "success" | "declined" | "invalid" | "failed";

interface OAuthCallbackCopy {
  readonly title: string;
  readonly heading: string;
  readonly body: string;
}

const MESSAGES: Record<OAuthLocale, Record<OAuthCallbackStatus, OAuthCallbackCopy>> = {
  ja: {
    success: {
      title: "Google サインイン完了 - K3 Code",
      heading: "Google サインインが完了しました",
      body: "K3 Code に戻って接続結果を確認してください。このタブは閉じて問題ありません。",
    },
    declined: {
      title: "Google サインイン中断 - K3 Code",
      heading: "Google サインインは完了しませんでした",
      body: "サインインがキャンセルされたか拒否されました。K3 Code からもう一度お試しください。",
    },
    invalid: {
      title: "無効なサインイン要求 - K3 Code",
      heading: "このサインイン要求は無効または期限切れです",
      body: "K3 Code に戻り、最初からサインインをやり直してください。",
    },
    failed: {
      title: "Google サインイン失敗 - K3 Code",
      heading: "認証情報の交換に失敗しました",
      body: "認証情報は保存されていません。K3 Code に戻って設定を確認し、再度お試しください。",
    },
  },
  en: {
    success: {
      title: "Google sign-in complete - K3 Code",
      heading: "Google sign-in completed",
      body: "Return to K3 Code to view the connection result. You can close this tab.",
    },
    declined: {
      title: "Google sign-in cancelled - K3 Code",
      heading: "Google sign-in was not completed",
      body: "Sign-in was cancelled or declined. Return to K3 Code to try again.",
    },
    invalid: {
      title: "Invalid sign-in request - K3 Code",
      heading: "This sign-in request is invalid or expired",
      body: "Return to K3 Code and start the sign-in flow again.",
    },
    failed: {
      title: "Google sign-in failed - K3 Code",
      heading: "Could not complete Google sign-in",
      body: "No credentials were saved. Return to K3 Code and try again.",
    },
  },
  zh: {
    success: {
      title: "Google 登录完成 - K3 Code",
      heading: "已完成 Google 登录",
      body: "请返回 K3 Code 查看连接结果。现在可以关闭此标签页。",
    },
    declined: {
      title: "Google 登录未完成 - K3 Code",
      heading: "Google 登录未完成",
      body: "登录已取消或被拒绝。请返回 K3 Code 重试。",
    },
    invalid: {
      title: "无效的登录请求 - K3 Code",
      heading: "此登录请求无效或已过期",
      body: "请返回 K3 Code 并重新开始登录。",
    },
    failed: {
      title: "Google 登录失败 - K3 Code",
      heading: "无法完成 Google 登录",
      body: "未保存任何凭据。请返回 K3 Code 后重试。",
    },
  },
  ko: {
    success: {
      title: "Google 로그인 완료 - K3 Code",
      heading: "Google 로그인이 완료되었습니다",
      body: "K3 Code로 돌아가 연결 결과를 확인하세요. 이 탭은 닫아도 됩니다.",
    },
    declined: {
      title: "Google 로그인 취소됨 - K3 Code",
      heading: "Google 로그인이 완료되지 않았습니다",
      body: "로그인이 취소되었거나 거부되었습니다. K3 Code에서 다시 시도하세요.",
    },
    invalid: {
      title: "잘못된 로그인 요청 - K3 Code",
      heading: "유효하지 않거나 만료된 로그인 요청입니다",
      body: "K3 Code로 돌아가 로그인을 다시 시작하세요.",
    },
    failed: {
      title: "Google 로그인 실패 - K3 Code",
      heading: "Google 로그인을 완료할 수 없습니다",
      body: "자격 증명이 저장되지 않았습니다. K3 Code로 돌아가 다시 시도하세요.",
    },
  },
  de: {
    success: {
      title: "Google-Anmeldung abgeschlossen - K3 Code",
      heading: "Google-Anmeldung abgeschlossen",
      body: "Kehre zu K3 Code zurück, um das Verbindungsergebnis zu prüfen. Du kannst diesen Tab schließen.",
    },
    declined: {
      title: "Google-Anmeldung abgebrochen - K3 Code",
      heading: "Google-Anmeldung nicht abgeschlossen",
      body: "Die Anmeldung wurde abgebrochen oder abgelehnt. Starte den Vorgang in K3 Code erneut.",
    },
    invalid: {
      title: "Ungültige Anmeldeanfrage - K3 Code",
      heading: "Diese Anmeldeanfrage ist ungültig oder abgelaufen",
      body: "Kehre zu K3 Code zurück und starte die Anmeldung erneut.",
    },
    failed: {
      title: "Google-Anmeldung fehlgeschlagen - K3 Code",
      heading: "Google-Anmeldung konnte nicht abgeschlossen werden",
      body: "Es wurden keine Zugangsdaten gespeichert. Kehre zu K3 Code zurück und versuche es erneut.",
    },
  },
  es: {
    success: {
      title: "Inicio de sesión en Google completado - K3 Code",
      heading: "Inicio de sesión en Google completado",
      body: "Vuelve a K3 Code para ver el resultado de la conexión. Puedes cerrar esta pestaña.",
    },
    declined: {
      title: "Inicio de sesión cancelado - K3 Code",
      heading: "No se completó el inicio de sesión en Google",
      body: "El inicio de sesión se canceló o rechazó. Vuelve a K3 Code para intentarlo de nuevo.",
    },
    invalid: {
      title: "Solicitud no válida - K3 Code",
      heading: "Esta solicitud de inicio de sesión no es válida o ha caducado",
      body: "Vuelve a K3 Code e inicia el proceso nuevamente.",
    },
    failed: {
      title: "Error al iniciar sesión - K3 Code",
      heading: "No se pudo completar el inicio de sesión en Google",
      body: "No se guardaron credenciales. Vuelve a K3 Code e inténtalo de nuevo.",
    },
  },
  fr: {
    success: {
      title: "Connexion Google terminée - K3 Code",
      heading: "Connexion Google terminée",
      body: "Revenez dans K3 Code pour vérifier le résultat de la connexion. Vous pouvez fermer cet onglet.",
    },
    declined: {
      title: "Connexion Google annulée - K3 Code",
      heading: "La connexion Google n'a pas été finalisée",
      body: "La connexion a été annulée ou refusée. Revenez dans K3 Code pour réessayer.",
    },
    invalid: {
      title: "Demande de connexion invalide - K3 Code",
      heading: "Cette demande de connexion est invalide ou expirée",
      body: "Revenez dans K3 Code et relancez la connexion.",
    },
    failed: {
      title: "Échec de la connexion Google - K3 Code",
      heading: "Impossible de finaliser la connexion Google",
      body: "Aucun identifiant n'a été enregistré. Revenez dans K3 Code et réessayez.",
    },
  },
  pl: {
    success: {
      title: "Logowanie Google zakończone - K3 Code",
      heading: "Logowanie do Google zostało zakończone",
      body: "Wróć do K3 Code, aby sprawdzić wynik połączenia. Możesz zamknąć tę kartę.",
    },
    declined: {
      title: "Logowanie Google anulowane - K3 Code",
      heading: "Logowanie do Google nie zostało ukończone",
      body: "Logowanie zostało anulowane lub odrzucone. Wróć do K3 Code i spróbuj ponownie.",
    },
    invalid: {
      title: "Nieprawidłowe żądanie logowania - K3 Code",
      heading: "To żądanie logowania jest nieprawidłowe lub wygasło",
      body: "Wróć do K3 Code i rozpocznij logowanie ponownie.",
    },
    failed: {
      title: "Błąd logowania Google - K3 Code",
      heading: "Nie udało się zakończyć logowania do Google",
      body: "Nie zapisano żadnych danych uwierzytelniających. Wróć do K3 Code i spróbuj ponownie.",
    },
  },
  "pt-BR": {
    success: {
      title: "Login do Google concluído - K3 Code",
      heading: "Login do Google concluído",
      body: "Volte ao K3 Code para ver o resultado da conexão. Você pode fechar esta aba.",
    },
    declined: {
      title: "Login do Google cancelado - K3 Code",
      heading: "O login do Google não foi concluído",
      body: "O login foi cancelado ou recusado. Volte ao K3 Code para tentar novamente.",
    },
    invalid: {
      title: "Solicitação de login inválida - K3 Code",
      heading: "Esta solicitação de login é inválida ou expirou",
      body: "Volte ao K3 Code e inicie o login novamente.",
    },
    failed: {
      title: "Falha no login do Google - K3 Code",
      heading: "Não foi possível concluir o login do Google",
      body: "Nenhuma credencial foi salva. Volte ao K3 Code e tente novamente.",
    },
  },
  ru: {
    success: {
      title: "Вход в Google выполнен - K3 Code",
      heading: "Вход в Google выполнен",
      body: "Вернитесь в K3 Code, чтобы проверить результат подключения. Эту вкладку можно закрыть.",
    },
    declined: {
      title: "Вход в Google отменён - K3 Code",
      heading: "Вход в Google не завершён",
      body: "Вход был отменён или отклонён. Вернитесь в K3 Code и попробуйте снова.",
    },
    invalid: {
      title: "Недействительный запрос входа - K3 Code",
      heading: "Этот запрос входа недействителен или устарел",
      body: "Вернитесь в K3 Code и начните вход заново.",
    },
    failed: {
      title: "Ошибка входа в Google - K3 Code",
      heading: "Не удалось завершить вход в Google",
      body: "Учётные данные не сохранены. Вернитесь в K3 Code и попробуйте снова.",
    },
  },
  sv: {
    success: {
      title: "Google-inloggning klar - K3 Code",
      heading: "Google-inloggningen är klar",
      body: "Gå tillbaka till K3 Code för att se anslutningsresultatet. Du kan stänga den här fliken.",
    },
    declined: {
      title: "Google-inloggning avbruten - K3 Code",
      heading: "Google-inloggningen slutfördes inte",
      body: "Inloggningen avbröts eller nekades. Gå tillbaka till K3 Code och försök igen.",
    },
    invalid: {
      title: "Ogiltig inloggningsbegäran - K3 Code",
      heading: "Den här inloggningsbegäran är ogiltig eller har gått ut",
      body: "Gå tillbaka till K3 Code och starta inloggningen igen.",
    },
    failed: {
      title: "Google-inloggning misslyckades - K3 Code",
      heading: "Det gick inte att slutföra Google-inloggningen",
      body: "Inga inloggningsuppgifter sparades. Gå tillbaka till K3 Code och försök igen.",
    },
  },
};

const SUPPORTED_BASE_LOCALES: Readonly<Record<string, OAuthLocale>> = {
  de: "de",
  en: "en",
  es: "es",
  fr: "fr",
  ja: "ja",
  ko: "ko",
  pl: "pl",
  pt: "pt-BR",
  ru: "ru",
  sv: "sv",
  zh: "zh",
};

export const GOOGLE_OAUTH_HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
} as const;

export function resolveOAuthLocale(
  acceptLanguage: string | readonly string[] | undefined,
): OAuthLocale {
  const header = Array.isArray(acceptLanguage)
    ? acceptLanguage.join(",")
    : typeof acceptLanguage === "string"
      ? acceptLanguage
      : "";
  if (!header.trim()) return "en";
  const candidates = header
    .split(",")
    .map((entry, index) => {
      const [rawTag = "", ...params] = entry.trim().split(";");
      const tag = rawTag.trim().toLowerCase();
      let q = 1;
      for (const param of params) {
        const match = /^q=([0-9]+(?:\.[0-9]+)?)$/i.exec(param.trim());
        if (match?.[1]) {
          const parsed = Number(match[1]);
          if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) q = parsed;
        }
      }
      return { tag, q, index };
    })
    .filter((entry) => entry.tag.length > 0 && entry.q > 0)
    .toSorted((a, b) => b.q - a.q || a.index - b.index);

  for (const { tag } of candidates) {
    if (tag === "pt-br") return "pt-BR";
    const base = tag.split("-")[0] ?? "";
    const matched = SUPPORTED_BASE_LOCALES[base];
    if (matched) return matched;
  }
  return "en";
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderGoogleOAuthHtml(
  status: OAuthCallbackStatus,
  acceptLanguage?: string | readonly string[] | undefined,
): string {
  const locale = resolveOAuthLocale(acceptLanguage);
  const copy = MESSAGES[locale][status];
  const ok = status === "success";
  const badge = ok ? "&#10003;" : "!";
  const accent = ok ? "#16a34a" : "#dc2626";
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(copy.title)}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font:15px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a}
main{width:min(460px,100%);padding:28px 26px;border-radius:14px;background:#fff;border:1px solid #e2e8f0;box-shadow:0 10px 30px rgba(15,23,42,.08)}
.badge{width:38px;height:38px;border-radius:999px;display:grid;place-items:center;margin-bottom:14px;font-weight:700;font-size:18px;color:#fff;background:${accent}}
h1{margin:0 0 8px;font-size:19px;line-height:1.35}
p{margin:0;color:#475569}
@media (prefers-color-scheme:dark){
body{background:#09090b;color:#f4f4f5}
main{background:#18181b;border-color:#27272a;box-shadow:0 10px 30px rgba(0,0,0,.4)}
p{color:#a1a1aa}
}
</style>
</head>
<body>
<main>
<div class="badge" aria-hidden="true">${badge}</div>
<h1>${escapeHtml(copy.heading)}</h1>
<p>${escapeHtml(copy.body)}</p>
</main>
</body>
</html>`;
}
