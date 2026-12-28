import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from './server.js';

// Ensure 127.0.0.1 / localhost bypasses any Windows HTTP_PROXY environment variable
const currentNoProxy = process.env.NO_PROXY || process.env.no_proxy || '';
if (!currentNoProxy.includes('127.0.0.1')) {
  process.env.NO_PROXY = [currentNoProxy, '127.0.0.1', 'localhost'].filter(Boolean).join(',');
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// dist/src/main.js -> server root is ../..
const serverRootDir = path.resolve(__dirname, '..', '..');
const port = Number(process.env.STUDIO_PORT || '3300');
const host = process.env.STUDIO_HOST || '127.0.0.1';

process.on('unhandledRejection', (reason) => {
  const ts = new Date().toISOString();
  console.error(
    `[sfpm-opencode-studio][${ts}] 未捕获的异步异常 (unhandledRejection):`,
    reason instanceof Error ? reason.stack || reason.message : reason,
  );
});

process.on('uncaughtException', (err) => {
  const ts = new Date().toISOString();
  console.error(
    `[sfpm-opencode-studio][${ts}] 未捕获的运行异常 (uncaughtException):`,
    err instanceof Error ? err.stack || err.message : err,
  );
});

const { httpServer } = createStudioServer({
  serverRootDir,
  port,
  host,
});

httpServer.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[sfpm-opencode-studio] 端口 ${port} 已被占用，请先关闭旧的服务进程后重试。`);
  } else {
    console.error(`[sfpm-opencode-studio] HTTP 服务异常:`, err.stack || err.message);
  }
});

httpServer.listen(port, host, () => {
  console.log(`[sfpm-opencode-studio] 桥接与模型代理服务已启动 -> http://${host}:${port}`);
  console.log(`[sfpm-opencode-studio] 数据与会话工作区目录 -> ${path.join(serverRootDir, 'data')}`);
});
