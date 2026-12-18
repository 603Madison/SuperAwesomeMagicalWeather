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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
