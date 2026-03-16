import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { nanoid } from "nanoid";
import { MessageType } from "./chat-types";
import type { OutgoingMessage } from "./chat-types";

export interface AgentConnectionForTransport {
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
}

export type WebSocketChatTransportOptions = {
  agent: AgentConnectionForTransport;
  prepareBody?: (options: {
    messages: UIMessage[];
    trigger: "submit-message" | "regenerate-message";
    messageId?: string;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  activeRequestIds?: Set<string>;
};

export class WebSocketChatTransport implements ChatTransport<UIMessage> {
  agent: AgentConnectionForTransport;
  private prepareBody?: WebSocketChatTransportOptions["prepareBody"];
  private activeRequestIds?: Set<string>;
  private _resumeResolver: ((data: { id: string }) => void) | null = null;
  private _resumeNoneResolver: (() => void) | null = null;

  constructor(options: WebSocketChatTransportOptions) {
    this.agent = options.agent;
    this.prepareBody = options.prepareBody;
    this.activeRequestIds = options.activeRequestIds;
  }

  handleStreamResuming(data: { id: string }): boolean {
    if (!this._resumeResolver) return false;
    this._resumeResolver(data);
    return true;
  }

  handleStreamResumeNone(): boolean {
    if (!this._resumeNoneResolver) return false;
    this._resumeNoneResolver();
    return true;
  }

  async sendMessages(options: {
    chatId: string;
    messages: UIMessage[];
    abortSignal: AbortSignal | undefined;
    trigger: "submit-message" | "regenerate-message";
    messageId?: string;
    body?: object;
    headers?: Record<string, string> | Headers;
    metadata?: unknown;
  }): Promise<ReadableStream<UIMessageChunk>> {
    const requestId = nanoid(8);
    const abortController = new AbortController();
    let completed = false;

    let extraBody: Record<string, unknown> = {};
    if (this.prepareBody) {
      extraBody = await this.prepareBody({
        messages: options.messages,
        trigger: options.trigger,
        messageId: options.messageId
      });
    }
    if (options.body) {
      extraBody = {
        ...extraBody,
        ...(options.body as Record<string, unknown>)
      };
    }

    const bodyPayload = JSON.stringify({
      messages: options.messages,
      trigger: options.trigger,
      ...extraBody
    });

    this.activeRequestIds?.add(requestId);

    const agent = this.agent;
    const activeIds = this.activeRequestIds;

    const finish = (action: () => void) => {
      if (completed) return;
      completed = true;
      try {
        action();
      } catch {
        // Stream may already be closed
      }
      activeIds?.delete(requestId);
      abortController.abort();
    };

    const abortError = new Error("Aborted");
    abortError.name = "AbortError";

    let streamController!: ReadableStreamDefaultController<UIMessageChunk>;

    const onAbort = () => {
      if (completed) return;
      try {
        agent.send(
          JSON.stringify({
            id: requestId,
            type: MessageType.CF_AGENT_CHAT_REQUEST_CANCEL
          })
        );
      } catch {
        // Ignore
      }
      finish(() => streamController.error(abortError));
    };

    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        streamController = controller;

        const onMessage = (event: MessageEvent) => {
          try {
            const data = JSON.parse(
              event.data as string
            ) as OutgoingMessage;

            if (data.type !== MessageType.CF_AGENT_USE_CHAT_RESPONSE) return;
            if ((data as { id: string }).id !== requestId) return;

            const responseData = data as {
              id: string;
              body: string;
              done: boolean;
              error?: boolean;
            };

            if (responseData.error) {
              finish(() =>
                controller.error(
                  new Error(responseData.body || "Stream error")
                )
              );
              return;
            }

            if (responseData.body?.trim()) {
              try {
                const chunk = JSON.parse(
                  responseData.body
                ) as UIMessageChunk;
                controller.enqueue(chunk);
              } catch {
                // Skip malformed
              }
            }

            if (responseData.done) {
              finish(() => controller.close());
            }
          } catch {
            // Ignore non-JSON
          }
        };

        agent.addEventListener("message", onMessage, {
          signal: abortController.signal
        });
      },
      cancel() {
        onAbort();
      }
    });

    if (options.abortSignal) {
      options.abortSignal.addEventListener("abort", onAbort, { once: true });
      if (options.abortSignal.aborted) onAbort();
    }

    agent.send(
      JSON.stringify({
        id: requestId,
        init: {
          method: "POST",
          body: bodyPayload
        },
        type: MessageType.CF_AGENT_USE_CHAT_REQUEST
      })
    );

    return stream;
  }

  async reconnectToStream(_options: {
    chatId: string;
  }): Promise<ReadableStream<UIMessageChunk> | null> {
    const activeIds = this.activeRequestIds;

    return new Promise<ReadableStream<UIMessageChunk> | null>((resolve) => {
      let resolved = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;

      const done = (value: ReadableStream<UIMessageChunk> | null) => {
        if (resolved) return;
        resolved = true;
        this._resumeResolver = null;
        this._resumeNoneResolver = null;
        if (timeout) clearTimeout(timeout);
        resolve(value);
      };

      this._resumeNoneResolver = () => done(null);

      this._resumeResolver = (data: { id: string }) => {
        const requestId = data.id;
        activeIds?.add(requestId);

        this.agent.send(
          JSON.stringify({
            type: MessageType.CF_AGENT_STREAM_RESUME_ACK,
            id: requestId
          })
        );

        done(this._createResumeStream(requestId));
      };

      try {
        this.agent.send(
          JSON.stringify({
            type: MessageType.CF_AGENT_STREAM_RESUME_REQUEST
          })
        );
      } catch {
        // WebSocket may already be closed
      }

      timeout = setTimeout(() => done(null), 5000);
    });
  }

  private _createResumeStream(
    requestId: string
  ): ReadableStream<UIMessageChunk> {
    const agent = this.agent;
    const activeIds = this.activeRequestIds;
    const chunkController = new AbortController();
    let completed = false;

    const finish = (action: () => void) => {
      if (completed) return;
      completed = true;
      try {
        action();
      } catch {
        // Stream may already be closed
      }
      activeIds?.delete(requestId);
      chunkController.abort();
    };

    return new ReadableStream<UIMessageChunk>({
      start(controller) {
        const onMessage = (event: MessageEvent) => {
          try {
            const data = JSON.parse(
              event.data as string
            ) as OutgoingMessage;

            if (data.type !== MessageType.CF_AGENT_USE_CHAT_RESPONSE) return;
            const responseData = data as {
              id: string;
              body: string;
              done: boolean;
              error?: boolean;
            };
            if (responseData.id !== requestId) return;

            if (responseData.error) {
              finish(() =>
                controller.error(
                  new Error(responseData.body || "Stream error")
                )
              );
              return;
            }

            if (responseData.body?.trim()) {
              try {
                const chunk = JSON.parse(
                  responseData.body
                ) as UIMessageChunk;
                controller.enqueue(chunk);
              } catch {
                // Skip malformed
              }
            }

            if (responseData.done) {
              finish(() => controller.close());
            }
          } catch {
            // Ignore non-JSON
          }
        };

        agent.addEventListener("message", onMessage, {
          signal: chunkController.signal
        });
      },
      cancel() {
        finish(() => {});
      }
    });
  }
}
