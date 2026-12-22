# 项目约束

- 定位：线下狼人杀上帝助手。讨论、手势和投票都在线下完成，玩家不在手机上提交行动或投票。
- 规则来源：`docs/ruleset-v1.md` 是未定稿草稿。遇到空白或冲突必须询问，不按“通常规则”补全，也不把 Mock 或演示页面的行为当作规则。
- 已经确认的决定记录在 `docs/decisions.md`；与草稿冲突时以它为准。

## 架构

- `src/domain` 不依赖 React、Supabase 或浏览器 API；随机源和时间由外部注入。
- 页面只通过 `RoomGateway` 访问数据；所有 adapter 必须通过同一套契约测试。
- 正式代码不从 `src/mocks` 导入数据。

## 安全

- 发给玩家的数据不得包含他人身份、上帝日志或夜间行动。
- 房间号不是凭证；服务端重新验证所有客户端输入。
- 发牌在可信后端使用安全随机源，禁止 `Math.random()`。
- 关键命令带 idempotency key 和 expected state version。
- 表结构与 RLS、权限测试同时提交，只通过 `supabase/migrations` 和 `supabase/functions` 变更。
- service-role key 不进入 `VITE_` 变量、前端、Git 或日志；凭证不进入 URL 或路由状态。
- 未经批准不连接或修改远程 Supabase。

## 工作方式

- 分支命名 `claude/<milestone>`；不直接在 main 开发，不 force push。
- 每个 commit 只有一个目的；格式化、重构和功能分开。
- 提交前运行 `npm run test`、`npm run build`、`npm run lint` 和 `npm run format`。
- 引入新依赖前先说明理由。
- 保留中文 UI、移动端优先、昏暗环境可读性和无障碍；不擅自重设计已完成的界面。
- 不删除 QA 截图、测试和演示页面。
- 里程碑要能在另一台设备上验收，并附人工验收步骤。
