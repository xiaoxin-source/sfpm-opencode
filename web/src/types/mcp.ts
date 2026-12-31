export type McpTransportType = 'remote' | 'local';
export type McpToolPolicy = 'allow' | 'ask' | 'deny';
export type McpConnectorCategory =
  | 'builtin'
  | 'collaboration'
  | 'engineering'
  | 'data'
  | 'browser'
  | 'custom';
export type McpConnectorSource = 'builtin' | 'recommended' | 'custom' | 'imported';

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSummary?: string;
  readOnlyHint?: boolean;
}

export interface McpConnectorTestResult {
  ok: boolean;
  testedAt: string;
  latencyMs: number;
  serverName?: string;
  serverVersion?: string;
  tools: McpToolInfo[];
  error?: string;
}

export interface McpConnectorLastTest {
  ok: boolean;
  testedAt: string;
  latencyMs: number;
  toolCount: number;
  serverName?: string;
  serverVersion?: string;
  error?: string;
}

export interface McpConnectorSummary {
  id: string;
  displayName: string;
  description: string;
  category: McpConnectorCategory;
  source: McpConnectorSource;
  transport: McpTransportType;
  enabled: boolean;
  builtIn: boolean;
  tags: string[];
  url?: string;
  headers?: Record<string, string>;
  secretHeaderKeys?: string[];
  command?: string[];
  environment?: Record<string, string>;
  secretEnvKeys?: string[];
  timeoutMs: number;
  defaultWritePolicy: McpToolPolicy;
  toolPolicies: Record<string, McpToolPolicy>;
  disabledTools: string[];
  discoveredTools: McpToolInfo[];
  lastTest?: McpConnectorLastTest;
  createdAt: string;
  updatedAt: string;
}

export interface RecommendedMcpTemplate {
  id: string;
  displayName: string;
  description: string;
  category: McpConnectorCategory;
  transport: McpTransportType;
  tags: string[];
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
  environment?: Record<string, string>;
  timeoutMs: number;
  setupHint: string;
  installed: boolean;
}

export interface SelectedConnectorRef {
  id: string;
  displayName: string;
}
