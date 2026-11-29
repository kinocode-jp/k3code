import React from "react";
import ReactDOM from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import "@fontsource-variable/inter";
import "./index.css";

import { GuestRelayPage } from "./components/guest/GuestRelayPage";
import { AnchoredToastProvider, ToastProvider } from "./components/ui/toast";
import { I18nProvider } from "./i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";

/**
 * K3 Relay のゲストのリンクが開く静的なページ（GitHub Pages に置く）の入口。アプリ全体の
 * 起動はしない。リンクや移動の部品が経路を求めるので、アドレスを変えない記憶の経路だけを置く。
 */
const router = createRouter({
  routeTree: createRootRoute({
    component: () => (
      <ToastProvider>
        <AnchoredToastProvider>
          <GuestRelayPage />
        </AnchoredToastProvider>
      </ToastProvider>
    ),
  }),
  history: createMemoryHistory({ initialEntries: ["/guest"] }),
});

startI18n();
void whenLocaleReady().then(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <I18nProvider>
        <AppAtomRegistryProvider>
          <RouterProvider router={router} />
        </AppAtomRegistryProvider>
      </I18nProvider>
    </React.StrictMode>,
  );
});
