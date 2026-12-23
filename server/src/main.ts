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

const { httpServer } = createStudioServer({
  serverRootDir,
  port,
  host,
});

httpServer.listen(port, host, () => {
  console.log(`[sfpm-opencode-studio] 桥接与模型代理服务已启动 -> http://${host}:${port}`);
  console.log(`[sfpm-opencode-studio] 数据与会话工作区目录 -> ${path.join(serverRootDir, 'data')}`);
});
