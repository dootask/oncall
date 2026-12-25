import { createFileRoute } from '@tanstack/react-router'
import {
  handleListAssignments,
  handleUpsertAssignment,
} from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/assignments')({
  server: {
    handlers: {
      GET: ({ request }) => handleListAssignments(request),
      PUT: ({ request }) => handleUpsertAssignment(request),
    },
  },
})
