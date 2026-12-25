import { createFileRoute } from '@tanstack/react-router'
import { handleCurrentOncall } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/current-oncall')({
  server: {
    handlers: {
      GET: ({ request }) => handleCurrentOncall(request),
    },
  },
})
