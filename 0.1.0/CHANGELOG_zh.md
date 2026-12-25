# 更新日志

## 0.1.0

- 首次发布「值班排班与轮值中心（oncall）」。
- 新增今日值班总览「当前当班卡片」（点击头像/人名直达 `openUserCard` 联系）与周/月双视图排班日历，支持单日覆盖调整、窄屏色块卡片与 CSV 导出。
- 新增多排班组、班次模板、基于 `selectUsers` 的轮值名单排序及一键自动排班（预览 + 仅填空白/覆盖）。
- 新增自助换班/代班申请与审批，支持原子更新排班表、机器人卡片直达与 `setAppBadge` 实时待办角标。
- 新增值班交接单，未闭环遗留项支持一键调用 `@dootask/tools` 原生 `addTask` 创建 DooTask 任务。
- 新增 Nitro 定时值班提醒与开放查询接口 `GET /apps/oncall/api/current-oncall`。
