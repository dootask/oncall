import { createFileRoute } from '@tanstack/react-router'
import { handleCancelSwap } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/swaps/$id/cancel')({
  server: {
    handlers: {
      POST: ({ request, params }) => handleCancelSwap(request, params.id),
    },
  },
})
