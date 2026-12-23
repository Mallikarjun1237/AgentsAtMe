import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { OwnerPortalApp } from "./portals/OwnerPortalApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OwnerPortalApp />
  </StrictMode>
);
