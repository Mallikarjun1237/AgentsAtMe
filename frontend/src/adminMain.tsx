import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { InfraAdminApp } from "./portals/InfraAdminApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <InfraAdminApp />
  </StrictMode>
);
