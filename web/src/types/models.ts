export interface ModelProfileDto {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  hasApiKey: boolean;
  modelId: string;
  isDefault?: boolean;
}

export interface TokenUsageSummary {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens?: number;
  requestCount: number;
  estimated?: boolean;
}

export interface HealthResponse {
  ok: boolean;
  settings: { opencodeServeUrl: string };
  opencode: {
    healthy: boolean;
    version?: string;
    error?: string;
    agents?: Array<{ name: string; mode: string; description?: string }>;
    mcpServers?: Record<string, { status: string; error?: string }>;
    skills?: Array<{ name: string; description?: string }>;
  };
}
