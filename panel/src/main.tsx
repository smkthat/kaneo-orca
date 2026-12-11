import { createRoot } from "react-dom/client";
import "@/index.css";
import "./panel.css";
import { App } from "./app/app";

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
