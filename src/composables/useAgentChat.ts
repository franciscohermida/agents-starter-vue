import { computed, watch, onUnmounted, type Ref } from "vue";
import { Chat } from "@ai-sdk/vue";
import { isToolUIPart, getToolName } from "ai";
import type { UIMessage } from "ai";
import { nanoid } from "nanoid";
import type { AgentConnection } from "./useAgent";
import { WebSocketChatTransport } from "./ws-chat-transport";
import { MessageType, type OutgoingMessage } from "./chat-types";
import { applyChunkToParts, type MessageParts } from "./message-builder";

export type OnToolCallCallback = (options: {
  toolCall: {
    toolCallId: string;
    toolName: string;
    input: unknown;
  };
  addToolOutput: (options: {
    toolCallId: string;
    output?: unknown;
    state?: "output-available" | "output-error";
    errorText?: string;
  }) => void;
}) => void | Promise<void>;

export interface UseAgentChatOptions {
  agent: Ref<AgentConnection>;
  onToolCall?: OnToolCallCallback;
}

export function useAgentChat(options: UseAgentChatOptions) {
  const { agent, onToolCall } = options;

  const processedToolCalls = new Set<string>();

  // Construct agent URL from the client
  const agentClient = agent.value as unknown as {
    _pk: string;
    _url?: string;
    _pkurl?: string;
  };

  const rawUrl = (agentClient._url || agentClient._pkurl || "")
    .replace("ws://", "http://")
    .replace("wss://", "https://");

  let agentUrlString = "";
  try {
    const agentUrl = new URL(rawUrl);
    agentUrl.searchParams.delete("_pk");
    agentUrlString = agentUrl.toString();
  } catch {
    agentUrlString = window.location.origin;
  }

  // Track active request IDs (from this tab)
  const localRequestIds = new Set<string>();

  // Create WebSocket transport
  const transport = new WebSocketChatTransport({
    agent: agent.value,
    activeRequestIds: localRequestIds
  });

  // Create AI SDK Chat instance with our WebSocket transport
  const chat = new Chat({
    id: agentUrlString,
    transport
  });

  // Reactive computed wrappers around the Chat's reactive state
  const messages = computed(() => chat.messages as UIMessage[]);
  const status = computed(() => chat.status as string);

  // Fetch initial messages and set them
  const fetchInitialMessages = async () => {
    try {
      const getMessagesUrl = new URL(agentUrlString);
      getMessagesUrl.pathname += "/get-messages";
      const response = await fetch(getMessagesUrl.toString());
      if (response.ok) {
        const text = await response.text();
        if (text.trim()) {
          const msgs = JSON.parse(text) as UIMessage[];
          chat.messages = msgs;
        }
      }
    } catch (e) {
      console.warn("Failed to fetch initial messages:", e);
    }
  };
  fetchInitialMessages();

  // Active stream ref for cross-tab broadcasts
  let activeStream: {
    id: string;
    messageId: string;
    parts: UIMessage["parts"];
    metadata?: Record<string, unknown>;
  } | null = null;

  // Flush active stream parts into messages
  function flushActiveStreamToMessages(activeMsg: typeof activeStream) {
    if (!activeMsg) return;
    const partialMessage = {
      id: activeMsg.messageId,
      role: "assistant" as const,
      parts: [...activeMsg.parts],
      ...(activeMsg.metadata != null && { metadata: activeMsg.metadata })
    } as UIMessage;

    const currentMessages = chat.messages as UIMessage[];
    const existingIdx = currentMessages.findIndex(
      (m: UIMessage) => m.id === activeMsg.messageId
    );

    if (existingIdx >= 0) {
      const updated = [...currentMessages];
      updated[existingIdx] = partialMessage;
      chat.messages = updated;
    } else {
      chat.messages = [...currentMessages, partialMessage];
    }
  }

  // Listen for agent messages (broadcasts, tool updates, etc.)
  const onAgentMessage = (event: MessageEvent) => {
    if (typeof event.data !== "string") return;
    let data: OutgoingMessage;
    try {
      data = JSON.parse(event.data) as OutgoingMessage;
    } catch {
      return;
    }

    switch (data.type) {
      case MessageType.CF_AGENT_CHAT_CLEAR:
        chat.messages = [];
        break;

      case MessageType.CF_AGENT_CHAT_MESSAGES:
        chat.messages = data.messages;
        break;

      case MessageType.CF_AGENT_MESSAGE_UPDATED: {
        const updatedMessage = data.message;
        const currentMessages = chat.messages as UIMessage[];
        let idx = currentMessages.findIndex(
          (m: UIMessage) => m.id === updatedMessage.id
        );

        if (idx < 0) {
          const updatedToolCallIds = new Set(
            updatedMessage.parts
              .filter(
                (p: UIMessage["parts"][number]) =>
                  "toolCallId" in p && p.toolCallId
              )
              .map(
                (p: UIMessage["parts"][number]) =>
                  (p as { toolCallId: string }).toolCallId
              )
          );
          if (updatedToolCallIds.size > 0) {
            idx = currentMessages.findIndex((m: UIMessage) =>
              m.parts.some(
                (p: UIMessage["parts"][number]) =>
                  "toolCallId" in p &&
                  updatedToolCallIds.has(
                    (p as { toolCallId: string }).toolCallId
                  )
              )
            );
          }
        }

        if (idx >= 0) {
          const updated = [...currentMessages];
          updated[idx] = { ...updatedMessage, id: currentMessages[idx].id };
          chat.messages = updated;
        } else {
          chat.messages = [...currentMessages, updatedMessage];
        }
        break;
      }

      case MessageType.CF_AGENT_STREAM_RESUME_NONE:
        transport.handleStreamResumeNone();
        break;

      case MessageType.CF_AGENT_STREAM_RESUMING: {
        if (transport.handleStreamResuming(data)) return;
        if (localRequestIds.has(data.id)) return;
        activeStream = {
          id: data.id,
          messageId: nanoid(),
          parts: []
        };
        agent.value.send(
          JSON.stringify({
            type: MessageType.CF_AGENT_STREAM_RESUME_ACK,
            id: data.id
          })
        );
        break;
      }

      case MessageType.CF_AGENT_USE_CHAT_RESPONSE: {
        if (localRequestIds.has(data.id)) return;

        if (!activeStream || activeStream.id !== data.id) {
          let messageId = nanoid();
          let existingParts: UIMessage["parts"] = [];

          if (data.continuation) {
            const currentMessages = chat.messages as UIMessage[];
            for (let i = currentMessages.length - 1; i >= 0; i--) {
              if (currentMessages[i].role === "assistant") {
                messageId = currentMessages[i].id;
                existingParts = [...currentMessages[i].parts];
                break;
              }
            }
          }

          activeStream = {
            id: data.id,
            messageId,
            parts: existingParts
          };
        }

        const isReplay = data.replay === true;

        if (data.body?.trim()) {
          try {
            const chunkData = JSON.parse(data.body);
            applyChunkToParts(
              activeStream.parts as MessageParts,
              chunkData
            );

            if (
              typeof chunkData.type === "string" &&
              (chunkData.type === "start" ||
                chunkData.type === "finish" ||
                chunkData.type === "message-metadata")
            ) {
              if (
                chunkData.messageId != null &&
                chunkData.type === "start"
              ) {
                activeStream.messageId = chunkData.messageId;
              }
              if (chunkData.messageMetadata != null) {
                activeStream.metadata = activeStream.metadata
                  ? {
                      ...activeStream.metadata,
                      ...chunkData.messageMetadata
                    }
                  : { ...chunkData.messageMetadata };
              }
            }

            if (!isReplay) {
              flushActiveStreamToMessages(activeStream);
            }
          } catch {
            // Skip malformed chunks
          }
        }

        if (data.done || data.error) {
          if (isReplay && activeStream) {
            flushActiveStreamToMessages(activeStream);
          }
          activeStream = null;
        } else if (data.replayComplete && activeStream) {
          flushActiveStreamToMessages(activeStream);
        }
        break;
      }
    }
  };

  agent.value.addEventListener("message", onAgentMessage);

  // Watch for new tool calls that need client-side handling
  watch(messages, (msgs) => {
    if (!onToolCall) return;
    const lastMsg = msgs[msgs.length - 1];
    if (!lastMsg || lastMsg.role !== "assistant") return;

    const pendingToolCalls = lastMsg.parts.filter(
      (part: UIMessage["parts"][number]) =>
        isToolUIPart(part) &&
        part.state === "input-available" &&
        !processedToolCalls.has(part.toolCallId)
    );

    for (const part of pendingToolCalls) {
      if (!isToolUIPart(part)) continue;
      const toolCallId = part.toolCallId;
      const toolName = getToolName(part);
      processedToolCalls.add(toolCallId);

      const addToolOutput = (opts: {
        toolCallId: string;
        output?: unknown;
        state?: "output-available" | "output-error";
        errorText?: string;
      }) => {
        agent.value.send(
          JSON.stringify({
            type: MessageType.CF_AGENT_TOOL_RESULT,
            toolCallId: opts.toolCallId,
            toolName,
            output: opts.output,
            ...(opts.state ? { state: opts.state } : {}),
            ...(opts.errorText !== undefined
              ? { errorText: opts.errorText }
              : {}),
            autoContinue: true
          })
        );
        chat.addToolResult({
          tool: toolName,
          toolCallId: opts.toolCallId,
          output:
            opts.state === "output-error"
              ? (opts.errorText ?? "Tool execution denied by user")
              : opts.output
        });
      };

      onToolCall({
        toolCall: { toolCallId, toolName, input: part.input },
        addToolOutput
      });
    }
  });

  // Tool approval wrapper that notifies server
  function wrappedAddToolApprovalResponse(args: {
    id: string;
    approved: boolean;
  }) {
    const currentMessages = chat.messages as UIMessage[];
    let toolCallId: string | undefined;
    for (const msg of currentMessages) {
      for (const part of msg.parts) {
        if (
          "toolCallId" in part &&
          "approval" in part &&
          (part.approval as { id?: string })?.id === args.id
        ) {
          toolCallId = part.toolCallId as string;
          break;
        }
      }
      if (toolCallId) break;
    }

    if (toolCallId) {
      agent.value.send(
        JSON.stringify({
          type: MessageType.CF_AGENT_TOOL_APPROVAL,
          toolCallId,
          approved: args.approved,
          autoContinue: true
        })
      );
    }

    chat.addToolApprovalResponse(args);
  }

  function clearHistory() {
    chat.messages = [];
    processedToolCalls.clear();
    agent.value.send(
      JSON.stringify({ type: MessageType.CF_AGENT_CHAT_CLEAR })
    );
  }

  function sendMessage(message: {
    role: string;
    parts: UIMessage["parts"];
  }) {
    chat.sendMessage(message as UIMessage);
  }

  function stopGeneration() {
    chat.stop();
  }

  onUnmounted(() => {
    agent.value.removeEventListener("message", onAgentMessage);
  });

  return {
    messages,
    sendMessage,
    clearHistory,
    addToolApprovalResponse: wrappedAddToolApprovalResponse,
    stop: stopGeneration,
    status
  };
}
