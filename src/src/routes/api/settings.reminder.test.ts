import { createFileRoute } from '@tanstack/react-router'
import { handleTestReminder } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/settings/reminder/test')({
  server: {
    handlers: {
      POST: ({ request }) => handleTestReminder(request),
    },
  },
})
