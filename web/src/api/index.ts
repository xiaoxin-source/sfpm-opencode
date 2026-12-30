import { chatApi, streamChatTurn } from './chat';
import { modelsApi } from './models';
import { skillsApi } from './skills';

export const studioApi = {
  ...modelsApi,
  ...chatApi,
  ...skillsApi,
};

export { chatApi, modelsApi, skillsApi, streamChatTurn };
