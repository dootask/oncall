import { defineTask } from 'nitro/task'
import { runReminderCheck } from '#/lib/reminder-job'

export default defineTask({
  meta: {
    name: 'oncall:reminder-check',
    description: '每分钟检查并发送值班提醒卡片',
  },
  async run() {
    const result = await runReminderCheck()
    if (result.due) {
      console.log('[oncall] reminder-check:', JSON.stringify(result))
    }
    return { result }
  },
})
