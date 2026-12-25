import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteSchedule,
  handleUpdateSchedule,
} from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/schedules/$id')({
  server: {
    handlers: {
      PUT: ({ request, params }) => handleUpdateSchedule(request, params.id),
      DELETE: ({ request, params }) => handleDeleteSchedule(request, params.id),
    },
  },
})
