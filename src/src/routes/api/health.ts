import { createFileRoute } from '@tanstack/react-router'
import { handleHealth } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: () => handleHealth(),
    },
  },
})
