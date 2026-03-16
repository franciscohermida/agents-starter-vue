import { ref, shallowRef, onUnmounted, type Ref } from "vue";
import { AgentClient } from "agents/client";
import type { MCPServersState } from "agents";

export interface UseAgentOptions {
  agent: string;
  name?: string;
  onOpen?: () => void;
  onClose?: (event: CloseEvent) => void;
  onError?: (event: Event) => void;
  onMessage?: (event: MessageEvent) => void;
  onMcpUpdate?: (state: MCPServersState) => void;
}

export interface AgentConnection {
  send: (data: string) => void;
  addEventListener: (
    type: string,
    listener: (event: MessageEvent) => void,
    options?: { signal?: AbortSignal }
  ) => void;
  removeEventListener: (
    type: string,
    listener: (event: MessageEvent) => void
  ) => void;
  call: <T = unknown>(
    method: string,
    args?: unknown[]
  ) => Promise<T>;
}

export function useAgent(options: UseAgentOptions): {
  agent: Ref<AgentConnection>;
  connected: Ref<boolean>;
} {
  const connected = ref(false);
  const { agent: agentName, name, onOpen, onClose, onError, onMessage, onMcpUpdate } = options;

  const client = new AgentClient({
    agent: agentName,
    name: name || "default",
    host: window.location.host
  });

  // Handle open
  client.addEventListener("open", () => {
    connected.value = true;
    onOpen?.();
  });

  // Handle close
  client.addEventListener("close", (event: CloseEvent) => {
    connected.value = false;
    onClose?.(event);
  });

  // Handle errors
  client.addEventListener("error", (event: Event) => {
    onError?.(event);
  });

  // Handle messages - intercept MCP updates, pass rest through
  client.addEventListener("message", (event: MessageEvent) => {
    if (typeof event.data === "string") {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "cf_agent_mcp_servers" && onMcpUpdate) {
          onMcpUpdate(data.mcp as MCPServersState);
          return;
        }
      } catch {
        // Not JSON
      }
    }
    onMessage?.(event);
  });

  const agentRef = shallowRef<AgentConnection>(client);

  onUnmounted(() => {
    client.close();
  });

  return {
    agent: agentRef,
    connected
  };
}
