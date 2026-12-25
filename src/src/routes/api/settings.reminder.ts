import { createFileRoute } from '@tanstack/react-router'
import {
  handleGetReminderSettings,
  handleSaveReminderSettings,
} from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/settings/reminder')({
  server: {
    handlers: {
      GET: ({ request }) => handleGetReminderSettings(request),
      PUT: ({ request }) => handleSaveReminderSettings(request),
    },
  },
})
