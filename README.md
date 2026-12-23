# Werewolf Manager

以线上为主的移动端狼人杀。应用负责建房、发牌、主持提词、事件记录与规则结算，每位玩家用自己的设备参与。线下局使用另一个项目 `wwolf-timesaver`，那里只有上帝操作。

## 当前状态

已经可用：

- **双身份**：第一套固定板，7 人 13 张牌。上帝固定 1 号并持一张牌，其他玩家各两张，在自己的设备上决定上下牌。金宝宝数量不符合时自动重抽，金宝宝确认顺序后会收到提示。
- **双身份的夜间**：上帝逐个环节念词，玩家在自己的设备上行动，天亮前统一结算。上帝能看到全部数据，可以代选、更正、撤销，也可以修改任何一张牌。
- **双身份的白天**：开枪、炸弹、逐票放逐、平票 PK、定序王子、白痴、老流氓和守墓人，可以从发牌玩到分出胜负。
- **双身份的警长**：第一夜之后竞选警长，1.5 票，移交或撕毁警徽；普狼可以在竞选和发言时自爆，并给狼队指刀。上帝不参加投票。开局可以选择没有警长。
- **单身份**：7 到 13 人，自由配置板子。
- **房间**：多台设备加入、选座、锁定与解锁、安全随机发牌、私密看牌、上帝查看全场身份、刷新后恢复。

尚未实现：刀穿、发言计时和复盘导出，单身份的正式流程，以及 Supabase 后端。单身份房间里的“夜间演示”使用固定数据，与真实对局无关。

产品需求见 [`docs/requirements.md`](docs/requirements.md)，规则草稿见 [`docs/ruleset-v1.md`](docs/ruleset-v1.md)，已经确认的决定见 [`docs/decisions.md`](docs/decisions.md)。

## 本地开发

要求 Node.js 22.12 或更高版本，推荐使用当前 LTS 版本。

```bash
npm install
npm run dev
```

开发服务器自带房间服务，不需要环境变量。房间只在内存里，重启后清空。`.env.example` 留给之后的 Supabase 接入。

## 在另一台设备上验收

```bash
npm run acceptance
```

它会构建项目，在 `127.0.0.1:4178` 启动房间服务，再用 Cloudflare 临时通道生成一个以 `trycloudflare.com` 结尾的网址。用另一台电脑或手机打开即可。

- 需要先把 `cloudflared` 放到 `.tunnel/cloudflared`，这个目录不进 Git。
- 网址要等几分钟才生效，有时超过十分钟。脚本确认能打开后才显示，等待时不要重新运行，否则可能被 Cloudflare 限流。
- 网址每次启动都会变。这台电脑要保持开机联网，按 Ctrl+C 停止并清空房间。
- 房间数据会经过 Cloudflare，拿到网址的人都能打开页面。
- 只在本机打开时，运行 `npm run acceptance -- --local`。
- 验收模式允许上帝用演示玩家补满空位，方便一两个人走完流程。

可用命令：

```bash
npm run dev        # 启动开发服务器
npm run build      # 类型检查，构建页面和房间服务
npm run start      # 运行已构建的页面和房间服务
npm run acceptance # 构建并通过临时网址供其他设备验收
npm run test       # 运行测试
npm run lint       # 运行静态检查
npm run format     # 检查代码格式
```

## 目录结构

```text
src/
  app/             应用入口、路由和全局布局
  application/     房间服务：凭证、版本、幂等和限流
  components/      跨业务复用的 UI 组件
  domain/          与框架无关的游戏模型、状态机和规则契约
  features/        按玩家、上帝等业务能力组织的页面与逻辑
  infrastructure/  RoomGateway 适配器、随机源和 Supabase 客户端
  server/          房间服务的 HTTP 接口
  styles/          全局样式与设计变量
  test/            测试环境配置
server/            Node 与 Vite 的接入层
scripts/           验收启动脚本
qa/                界面截图与对应的浏览器脚本
supabase/
  functions/       可信后端命令，例如安全发牌与关键结算
  migrations/      数据库结构、RLS 策略和清理任务
```

领域层不得依赖 React 或 Supabase。UI 通过领域命令驱动状态变化，后端负责权限校验、幂等控制和私密信息隔离。

## 界面截图

- `qa/dual-sheriff/`：警长竞选的五种走法：当选、两次平票、竞选中自爆、移交警徽、炸弹炸死警长。
- `qa/dual-day/`：双身份玩完整局，每天由六名玩家在各自设备上投票，直到分出胜负。
- `qa/dual-night/`：双身份的第一夜，七台设备各自行动。
- `qa/dual-deal/`：双身份从建房到确认上下牌，一位上帝加六位玩家。
- `qa/room-flow/`：单身份房间流程。
- 以上五个脚本用互相隔离的浏览器走完整个流程，并检查每台设备收到的数据。
- `qa/night-flow/`：夜间演示。
- `qa/style-system/`：接入房间服务之前的界面基线。其中建房和加入页面的文案已经改变，脚本不再适用。
