import { createFileRoute } from '@tanstack/react-router'
import { handleRejectSwap } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/swaps/$id/reject')({
  server: {
    handlers: {
      POST: ({ request, params }) => handleRejectSwap(request, params.id),
    },
  },
})
