import { resolve } from "path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function multiPortalSpaDevMiddleware(): Plugin {
  return {
    name: "multi-portal-spa-dev",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const rawUrl = req.url || "/";
        const urlPath = rawUrl.split("?")[0];
        if (urlPath.startsWith("/api") || urlPath.startsWith("/@") || urlPath.includes(".")) {
          return next();
        }
        if (urlPath === "/it" || urlPath.startsWith("/it/")) {
          req.url = "/it.html";
        } else if (urlPath === "/admin" || urlPath.startsWith("/admin/")) {
          req.url = "/admin.html";
        } else if (urlPath === "/owner" || urlPath.startsWith("/owner/")) {
          req.url = "/owner.html";
        }
        return next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), multiPortalSpaDevMiddleware()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        it: resolve(__dirname, "it.html"),
        admin: resolve(__dirname, "admin.html"),
        owner: resolve(__dirname, "owner.html"),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
