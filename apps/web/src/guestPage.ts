/** The page a guest link opens. It shows one shared thread to a browser with no T3 session. */
export const GUEST_PAGE_PATH = "/guest";

export function isGuestPage(): boolean {
  // K3 Relay の静的なページ（guest.html）は置き場所しだいで経路が変わるので、属性でも見分ける。
  return (
    window.location.pathname === GUEST_PAGE_PATH ||
    document.documentElement.hasAttribute("data-guest-page")
  );
}
