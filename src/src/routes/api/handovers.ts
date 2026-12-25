import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateHandover,
  handleListHandovers,
} from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/handovers')({
  server: {
    handlers: {
      GET: ({ request }) => handleListHandovers(request),
      POST: ({ request }) => handleCreateHandover(request),
    },
  },
})
