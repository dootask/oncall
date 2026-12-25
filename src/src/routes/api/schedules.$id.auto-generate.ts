import { createFileRoute } from '@tanstack/react-router'
import { handleAutoGenerate } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/schedules/$id/auto-generate')({
  server: {
    handlers: {
      POST: ({ request, params }) => handleAutoGenerate(request, params.id),
    },
  },
})
