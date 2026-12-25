import { createFileRoute } from '@tanstack/react-router'
import { handleApproveSwap } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/swaps/$id/approve')({
  server: {
    handlers: {
      POST: ({ request, params }) => handleApproveSwap(request, params.id),
    },
  },
})
