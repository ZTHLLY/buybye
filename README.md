# BuyBye

使用 Node.js ≥ 24.16 和 pnpm 11.5.1，在仓库根目录运行：

```sh
pnpm install
pnpm dev
```

打开 http://127.0.0.1:8000，点击 **Hello World**。Vite 将同源的
`GET /api/hello` 转发到 Agent（http://127.0.0.1:3000）。Agent 通过一个
Streamable HTTP 客户端并行调用 http://127.0.0.1:3001/mcp 上的
`ingestion_hello`、`research_hello`、`memory_hello`，不启动 stdio 子进程。

- `GET http://127.0.0.1:3000/health` 按模块返回共享客户端的初始化状态，不探测 MCP 是否在线。
- 初始化和单次调用分别限时 5 秒。单个工具超时显示 `timeout`，其他调用错误显示
  `tool_error`，成功结果保留。若出现 `startup_failed`，请先确保 MCP 可用，再重启 Agent。
- 分开运行时，在根目录依次用三个终端执行 `node mcp/index.ts`、
  `node apps/server/index.ts`、`pnpm --filter @buybye/web dev`。

检查：`pnpm typecheck`、`pnpm test`、`pnpm build`。
