import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  // Electron 生产环境通过自定义 app:// 协议加载 dist/index.html，
  // 必须使用相对路径，静态资源才能被正确解析
  base: "./",
  esbuild: { include: /\.([cm]?ts|[jt]sx)$/ },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return
          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/scheduler/")
          ) {
            return "vendor-react"
          }
          if (id.includes("/date-fns/") || id.includes("/react-day-picker/")) {
            return "vendor-date"
          }
          if (
            id.includes("/@base-ui/react/") ||
            id.includes("/lucide-react/") ||
            id.includes("/sonner/") ||
            id.includes("/class-variance-authority/") ||
            id.includes("/clsx/") ||
            id.includes("/tailwind-merge/")
          ) {
            return "vendor-ui"
          }
        },
      },
    },
  },
  server: {
    // 固定端口，便于 electron:dev 里的 wait-on 判断开发服务器是否就绪
    port: 5173,
    strictPort: true,
  },
})
