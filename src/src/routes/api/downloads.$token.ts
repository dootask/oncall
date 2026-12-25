import { createFileRoute } from '@tanstack/react-router'
import { handleConsumeDownload } from '#/lib/handlers/oncall'

export const Route = createFileRoute('/api/downloads/$token')({
  server: {
    handlers: {
      GET: ({ params }) => handleConsumeDownload(params.token),
    },
  },
})
