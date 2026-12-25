import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

// 插件挂载在主程序的 /apps/oncall 前缀下，资源 URL 与路由都要带这个 base。
// 与 router.tsx 的 basepath、0.1.0/nginx.conf、0.1.0/config.yml 保持四处一致。
const config = defineConfig({
  base: '/apps/oncall/',
  resolve: { tsconfigPaths: true },
  plugins: [
    nitro({
      baseURL: '/',
      rollupConfig: { external: [/^@sentry\//] },
      experimental: { tasks: true },
      tasks: {
        'oncall:reminder-check': {
          handler: fileURLToPath(
            new URL('./src/tasks/reminder-check.ts', import.meta.url),
          ),
          description: '每分钟检查并发送值班提醒卡片',
        },
      },
      scheduledTasks: {
        '* * * * *': ['oncall:reminder-check'],
      },
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config
