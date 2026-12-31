import { chatApi, streamChatTurn } from './chat';
import { mcpApi } from './mcp';
import { modelsApi } from './models';
import { skillsApi } from './skills';

export const studioApi = {
  ...modelsApi,
  ...chatApi,
  ...skillsApi,
  ...mcpApi,
};

export { chatApi, mcpApi, modelsApi, skillsApi, streamChatTurn };
export type { SaveMcpConnectorPayload } from './mcp';
