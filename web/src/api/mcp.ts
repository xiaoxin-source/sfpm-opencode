import type {
  McpConnectorCategory,
  McpConnectorSource,
  McpConnectorSummary,
  McpConnectorTestResult,
  McpToolInfo,
  McpToolPolicy,
  McpTransportType,
  RecommendedMcpTemplate,
} from '../types';
import { requestJson } from './client';

export interface SaveMcpConnectorPayload {
  id?: string;
  displayName: string;
  description?: string;
  category?: McpConnectorCategory;
  source?: McpConnectorSource;
  transport: McpTransportType;
  enabled?: boolean;
  tags?: string[];
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
  environment?: Record<string, string>;
  timeoutMs?: number;
  defaultWritePolicy?: McpToolPolicy;
  toolPolicies?: Record<string, McpToolPolicy>;
  disabledTools?: string[];
  discoveredTools?: McpToolInfo[];
}

export const mcpApi = {
  listMcpConnectors: () =>
    requestJson<{
      connectors: McpConnectorSummary[];
      recommended: RecommendedMcpTemplate[];
    }>('/api/mcp'),

  getMcpConnector: (id: string) =>
    requestJson<{ connector: McpConnectorSummary }>(`/api/mcp/${encodeURIComponent(id)}`),

  saveMcpConnector: (payload: SaveMcpConnectorPayload) =>
    requestJson<{ connector: McpConnectorSummary }>('/api/mcp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleMcpConnector: (id: string, enabled: boolean) =>
    requestJson<{ connector: McpConnectorSummary }>(`/api/mcp/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  updateMcpToolPermissions: (
    id: string,
    payload: {
      disabledTools?: string[];
      toolPolicies?: Record<string, McpToolPolicy>;
      defaultWritePolicy?: McpToolPolicy;
    },
  ) =>
    requestJson<{ connector: McpConnectorSummary }>(`/api/mcp/${encodeURIComponent(id)}/tools`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateMcpDisabledTools: (id: string, disabledTools: string[]) =>
    requestJson<{ connector: McpConnectorSummary }>(`/api/mcp/${encodeURIComponent(id)}/tools`, {
      method: 'PATCH',
      body: JSON.stringify({ disabledTools }),
    }),

  deleteMcpConnector: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/mcp/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testMcpConnector: (id: string) =>
    requestJson<{ result: McpConnectorTestResult; connector: McpConnectorSummary }>(
      `/api/mcp/${encodeURIComponent(id)}/test`,
      { method: 'POST', body: '{}' },
    ),

  testMcpDraft: (payload: {
    id?: string;
    transport: McpTransportType;
    url?: string;
    headers?: Record<string, string>;
    command?: string[];
    environment?: Record<string, string>;
    timeoutMs?: number;
  }) =>
    requestJson<{ result: McpConnectorTestResult }>('/api/mcp/test-draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importMcpJson: (rawJson: string) =>
    requestJson<{ imported: McpConnectorSummary[]; count: number }>('/api/mcp/import-json', {
      method: 'POST',
      body: JSON.stringify({ rawJson }),
    }),
};
