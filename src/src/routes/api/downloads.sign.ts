import { createFileRoute } from '@tanstack/react-router'
import { handleSignDownload } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/downloads/sign')({
  server: {
    handlers: {
      POST: ({ request }) => handleSignDownload(request),
    },
  },
})
