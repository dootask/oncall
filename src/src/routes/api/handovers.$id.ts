import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteHandover,
  handleUpdateHandover,
} from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/handovers/$id')({
  server: {
    handlers: {
      PUT: ({ request, params }) => handleUpdateHandover(request, params.id),
      DELETE: ({ request, params }) => handleDeleteHandover(request, params.id),
    },
  },
})
