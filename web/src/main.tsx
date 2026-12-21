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
import { currentSubscription, registerServiceWorker } from "./lib/push";

// Keep the push worker alive only for people who opted in (Settings › Notifications). No
// registration on a cold first visit — the app stores nothing and runs no code the user didn't ask for.
if (currentSubscription()) void registerServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
