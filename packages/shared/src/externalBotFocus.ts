/**
 * 会話が 1 つの外部ボットを内蔵ブラウザで開いたとき、会話を広く見せる。サイト自身に畳む機能があれば
 * それを使い、無いサイトだけ `style` を直接書き換える（CSP が `<style>` を拒むことがある）。
 * どちらも、サイト側の作りが変わって要素が無ければ何もしない。
 */
export const EXTERNAL_BOT_FOCUS_SCRIPT = `(() => {
  const rule = {
    // 畳んだあとも細い列が残り、新しいチャットやアカウントのメニューは使える。
    "chatgpt.com": { path: "/dots", collapse: "[aria-controls='app-shell-sidebar']" },
    // 畳むと列は消えるが、開くボタンと「タスク（入力待ち）」のボタンは画面に残る。
    "claude.ai": { path: "/duet", collapse: "[data-part='rail-fold']" },
    // 右の情報パネル（承認など）は隠さない。
    "muse.ai": {
      path: "/",
      hide: "[data-hatch-dock], [data-hatch-mobile-nav], " +
        "[data-radix-popper-content-wrapper]:has([data-pel-impression^='desktop_app_upsell'])",
      spacing: [
        ["[data-hatch-full-page-shell]", "margin-inline-start", "0px"],
        ["[data-hatch-shell-composer-layer]", "left", "0px"],
        // 下部メニューがある狭い幅（768px 未満）だけ、入力欄の下に 12px 残す。
        ["[data-hatch-shell-composer-layer]", "padding-bottom", "max(0px, min(12px, (768px - 100vw) * 99))"],
      ],
    },
  }[location.hostname];
  if (!rule || window !== window.top || window.__k3BotFocus) return;
  window.__k3BotFocus = true;
  const key = "k3code:show-bot-sidebar";
  const onBot = () => {
    const page = location.pathname.replace(/^\\/[a-z]{2}(-[A-Za-z0-9]+)*(?=\\/)/, "");
    return page === rule.path || page.startsWith(rule.path + "/");
  };
  let apply;
  if (rule.collapse) {
    // touched のあとは利用者の操作を優先して、勝手に畳まない。
    let touched = false;
    let collapsed = false;
    const find = (expanded) =>
      [...document.querySelectorAll(rule.collapse + "[aria-expanded='" + expanded + "']")]
        .find((element) =>
          element.getBoundingClientRect().width > 0 && getComputedStyle(element).visibility !== "hidden");
    apply = () => {
      if (!onBot()) {
        if (collapsed) find(false)?.click();
        collapsed = false;
        touched = false;
        return;
      }
      if (touched || collapsed || localStorage.getItem(key) === "1") return;
      const button = find(true);
      if (!button) return;
      collapsed = true;
      button.click();
    };
    const touch = (event) => {
      if (!event.isTrusted || !onBot()) return;
      touched = true;
      const toggled = event.type === "click"
        ? event.target.closest?.(rule.collapse)
        : (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b";
      if (!toggled) return;
      collapsed = false;
      // 重ねるだけで開くサイトがあるので、押す前の属性ではなく、押したあとの状態を覚える。
      setTimeout(() => localStorage.setItem(key, find(false) ? "0" : "1"), 600);
    };
    document.addEventListener("click", touch, true);
    document.addEventListener("keydown", touch, true);
  } else {
    const changed = new Map();
    const button = document.createElement("button");
    const label = navigator.language.startsWith("ja") ? "メニューの表示を切り替え" : "Toggle menu";
    button.type = "button";
    button.textContent = "☰";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.style.cssText = "position:fixed;left:12px;top:56px;z-index:2147483647;width:28px;height:28px;" +
      "border-radius:6px;border:1px solid #8886;background:#8882;color:inherit;cursor:pointer";
    const set = (elements, property, value) => {
      for (const element of elements) {
        const properties = changed.get(element) ?? new Map();
        const current = element.style.getPropertyValue(property);
        const entry = properties.get(property);
        if (entry && current === entry.applied) continue;
        element.style.setProperty(property, value, "important");
        properties.set(property, { previous: current, applied: element.style.getPropertyValue(property) });
        changed.set(element, properties);
      }
    };
    apply = () => {
      const found = onBot() ? document.querySelectorAll(rule.hide) : [];
      const hide = found.length > 0 && localStorage.getItem(key) !== "1";
      for (const [element, properties] of changed) {
        if (hide && element.isConnected) continue;
        for (const [property, { previous }] of properties) element.style.setProperty(property, previous);
        changed.delete(element);
      }
      if (hide) {
        set(found, "display", "none");
        for (const [target, property, value] of rule.spacing) {
          set(document.querySelectorAll(target), property, value);
        }
      }
      if (found.length === 0) button.remove();
      else if (!button.isConnected) document.body.append(button);
    };
    button.addEventListener("click", () => {
      localStorage.setItem(key, localStorage.getItem(key) === "1" ? "0" : "1");
      apply();
    });
  }
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      apply();
    });
  }).observe(document, { childList: true, subtree: true });
  if (document.body) apply();
})();`;
