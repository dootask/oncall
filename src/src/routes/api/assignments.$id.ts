import { createFileRoute } from '@tanstack/react-router'
import { handleDeleteAssignment } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/assignments/$id')({
  server: {
    handlers: {
      DELETE: ({ request, params }) => handleDeleteAssignment(request, params.id),
    },
  },
})
