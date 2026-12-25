import { createFileRoute } from '@tanstack/react-router'
import { handleCreateSwap, handleListSwaps } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/swaps')({
  server: {
    handlers: {
      GET: ({ request }) => handleListSwaps(request),
      POST: ({ request }) => handleCreateSwap(request),
    },
  },
})
