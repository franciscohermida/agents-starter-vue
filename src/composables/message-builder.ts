import type { UIMessage } from "ai";

export type MessageParts = UIMessage["parts"];
export type MessagePart = MessageParts[number];

export type StreamChunkData = {
  type: string;
  id?: string;
  delta?: string;
  text?: string;
  mediaType?: string;
  url?: string;
  sourceId?: string;
  title?: string;
  filename?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  inputTextDelta?: string;
  output?: unknown;
  state?: string;
  errorText?: string;
  preliminary?: boolean;
  approvalId?: string;
  providerMetadata?: Record<string, unknown>;
  providerExecuted?: boolean;
  data?: unknown;
  transient?: boolean;
  [key: string]: unknown;
};

export function applyChunkToParts(
  parts: MessagePart[],
  chunk: StreamChunkData
): boolean {
  switch (chunk.type) {
    case "text-start":
      parts.push({ type: "text", text: "", state: "streaming" } as MessagePart);
      return true;

    case "text-delta": {
      const lastText = findLastPartByType(parts, "text");
      if (lastText && lastText.type === "text") {
        (lastText as { text: string }).text += chunk.delta ?? "";
      } else {
        parts.push({
          type: "text",
          text: chunk.delta ?? "",
          state: "streaming"
        } as MessagePart);
      }
      return true;
    }

    case "text-end": {
      const lastText = findLastPartByType(parts, "text");
      if (lastText && "state" in lastText) {
        (lastText as { state: string }).state = "done";
      }
      return true;
    }

    case "reasoning-start":
      parts.push({
        type: "reasoning",
        text: "",
        state: "streaming"
      } as MessagePart);
      return true;

    case "reasoning-delta": {
      const lastReasoning = findLastPartByType(parts, "reasoning");
      if (lastReasoning && lastReasoning.type === "reasoning") {
        (lastReasoning as { text: string }).text += chunk.delta ?? "";
      } else {
        parts.push({
          type: "reasoning",
          text: chunk.delta ?? "",
          state: "streaming"
        } as MessagePart);
      }
      return true;
    }

    case "reasoning-end": {
      const lastReasoning = findLastPartByType(parts, "reasoning");
      if (lastReasoning && "state" in lastReasoning) {
        (lastReasoning as { state: string }).state = "done";
      }
      return true;
    }

    case "file":
      parts.push({
        type: "file",
        mediaType: chunk.mediaType,
        url: chunk.url
      } as MessagePart);
      return true;

    case "source-url":
      parts.push({
        type: "source-url",
        sourceId: chunk.sourceId,
        url: chunk.url,
        title: chunk.title,
        providerMetadata: chunk.providerMetadata
      } as MessagePart);
      return true;

    case "tool-input-start":
      parts.push({
        type: `tool-${chunk.toolName}`,
        toolCallId: chunk.toolCallId,
        toolName: chunk.toolName,
        state: "input-streaming",
        input: undefined,
        ...(chunk.providerExecuted != null
          ? { providerExecuted: chunk.providerExecuted }
          : {}),
        ...(chunk.providerMetadata != null
          ? { callProviderMetadata: chunk.providerMetadata }
          : {})
      } as MessagePart);
      return true;

    case "tool-input-delta": {
      const toolPart = findToolPartByCallId(parts, chunk.toolCallId);
      if (toolPart) {
        (toolPart as Record<string, unknown>).input = chunk.input;
      }
      return true;
    }

    case "tool-input-available": {
      const existing = findToolPartByCallId(parts, chunk.toolCallId);
      if (existing) {
        const p = existing as Record<string, unknown>;
        p.state = "input-available";
        p.input = chunk.input;
      } else {
        parts.push({
          type: `tool-${chunk.toolName}`,
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          state: "input-available",
          input: chunk.input
        } as MessagePart);
      }
      return true;
    }

    case "tool-approval-request": {
      const toolPart = findToolPartByCallId(parts, chunk.toolCallId);
      if (toolPart) {
        const p = toolPart as Record<string, unknown>;
        p.state = "approval-requested";
        p.approval = { id: chunk.approvalId };
      }
      return true;
    }

    case "tool-output-denied": {
      const toolPart = findToolPartByCallId(parts, chunk.toolCallId);
      if (toolPart) {
        (toolPart as Record<string, unknown>).state = "output-denied";
      }
      return true;
    }

    case "tool-output-available": {
      const toolPart = findToolPartByCallId(parts, chunk.toolCallId);
      if (toolPart) {
        const p = toolPart as Record<string, unknown>;
        p.state = "output-available";
        p.output = chunk.output;
      }
      return true;
    }

    case "tool-output-error": {
      const toolPart = findToolPartByCallId(parts, chunk.toolCallId);
      if (toolPart) {
        const p = toolPart as Record<string, unknown>;
        p.state = "output-error";
        p.errorText = chunk.errorText;
      }
      return true;
    }

    case "step-start":
    case "start-step":
      parts.push({ type: "step-start" } as MessagePart);
      return true;

    default: {
      if (chunk.type.startsWith("data-")) {
        if (chunk.transient) return true;
        if (chunk.id != null) {
          const existing = findDataPartByTypeAndId(
            parts,
            chunk.type,
            chunk.id
          );
          if (existing) {
            (existing as Record<string, unknown>).data = chunk.data;
            return true;
          }
        }
        parts.push({
          type: chunk.type,
          ...(chunk.id != null && { id: chunk.id }),
          data: chunk.data
        } as MessagePart);
        return true;
      }
      return false;
    }
  }
}

function findLastPartByType(
  parts: MessagePart[],
  type: string
): MessagePart | undefined {
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].type === type) return parts[i];
  }
  return undefined;
}

function findToolPartByCallId(
  parts: MessagePart[],
  toolCallId: string | undefined
): MessagePart | undefined {
  if (!toolCallId) return undefined;
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if ("toolCallId" in p && p.toolCallId === toolCallId) return p;
  }
  return undefined;
}

function findDataPartByTypeAndId(
  parts: MessagePart[],
  type: string,
  id: string
): MessagePart | undefined {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (p.type === type && "id" in p && (p as { id: string }).id === id)
      return p;
  }
  return undefined;
}
