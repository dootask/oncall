import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateSchedule,
  handleListSchedules,
} from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/schedules')({
  server: {
    handlers: {
      GET: ({ request }) => handleListSchedules(request),
      POST: ({ request }) => handleCreateSchedule(request),
    },
  },
})
