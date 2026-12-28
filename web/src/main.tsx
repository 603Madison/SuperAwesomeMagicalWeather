import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Lexend variable weights, same set as ui/Fonts.kt loads on mobile (Light→Bold).
import "@fontsource/lexend/latin-300.css";
import "@fontsource/lexend/latin-400.css";
import "@fontsource/lexend/latin-500.css";
import "@fontsource/lexend/latin-600.css";
import "@fontsource/lexend/latin-700.css";
import "@fontsource/lexend/latin-ext-300.css";
import "@fontsource/lexend/latin-ext-400.css";
import "@fontsource/lexend/latin-ext-500.css";
import "@fontsource/lexend/latin-ext-600.css";
import "@fontsource/lexend/latin-ext-700.css";
import "./styles.css";
import { App } from "./App";
import { currentSubscription, registerServiceWorker, syncWorkerStore, syncWorkerUnits } from "./lib/push";
import { useSettings } from "./lib/state";

// Keep the push worker alive only for people who opted in (Settings › Notifications). No
// registration on a cold first visit — the app stores nothing and runs no code the user didn't ask for.
const watching = currentSubscription();
if (watching) {
  void registerServiceWorker();
  // Hand the worker its token + units (IndexedDB; it has no localStorage), including tokens an
  // older version left in localStorage only. The watched place is the subscription's nickname.
  const place = useSettings.getState().places.find((p) => p.nickname === watching.nickname) ?? null;
  void syncWorkerStore(place);
}
// The worker composes rain/tonight wording in the user's units: keep its copy current.
useSettings.subscribe((state, prev) => {
  if (state.units !== prev.units) void syncWorkerUnits(state.units);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
