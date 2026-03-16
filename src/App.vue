<script setup lang="ts">
import { ref, computed } from "vue";
import { isToolUIPart, getToolName } from "ai";
import type { UIMessage } from "ai";
import type { MCPServersState } from "agents";
import { Toaster, toast } from "vue-sonner";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageContent,
  MessageResponse
} from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea
} from "@/components/ai-elements/prompt-input";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger
} from "@/components/ai-elements/reasoning";
import {
  Tool,
  ToolHeader,
  ToolContent,
  ToolOutput
} from "@/components/ai-elements/tool";
import { Loader } from "@/components/ai-elements/loader";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover";

import {
  Sun,
  Moon,
  Trash2,
  Bug,
  Plug,
  Plus,
  X,
  Wrench,
  LogIn,
  MessageCircle,
  Circle,
  CheckCircle,
  XCircle
} from "lucide-vue-next";

import { useAgent } from "@/composables/useAgent";
import { useAgentChat } from "@/composables/useAgentChat";

// ── Theme toggle ──────────────────────────────────────────────────────

const dark = ref(document.documentElement.classList.contains("dark"));

function toggleTheme() {
  dark.value = !dark.value;
  const mode = dark.value ? "dark" : "light";
  document.documentElement.classList.toggle("dark", dark.value);
  document.documentElement.style.colorScheme = mode;
  localStorage.setItem("theme", mode);
}

// ── Agent connection ──────────────────────────────────────────────────

const mcpState = ref<MCPServersState>({
  prompts: [],
  resources: [],
  servers: {},
  tools: []
});

const { agent, connected } = useAgent({
  agent: "ChatAgent",
  onOpen: () => {},
  onClose: () => {},
  onError: (error) => console.error("WebSocket error:", error),
  onMcpUpdate: (state) => {
    mcpState.value = state;
  },
  onMessage: (message) => {
    try {
      const data = JSON.parse(String(message.data));
      if (data.type === "scheduled-task") {
        toast("Scheduled task completed", {
          description: data.description,
          duration: Infinity,
          closeButton: true
        });
      }
    } catch {
      // Not JSON or not our event
    }
  }
});

// ── Chat ──────────────────────────────────────────────────────────────

const {
  messages,
  sendMessage,
  clearHistory,
  addToolApprovalResponse,
  stop,
  status
} = useAgentChat({
  agent,
  onToolCall: async (event) => {
    if (
      "addToolOutput" in event &&
      event.toolCall.toolName === "getUserTimezone"
    ) {
      event.addToolOutput({
        toolCallId: event.toolCall.toolCallId,
        output: {
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          localTime: new Date().toLocaleTimeString()
        }
      });
    }
  }
});

const isStreaming = computed(
  () => status.value === "streaming" || status.value === "submitted"
);

// ── Debug mode ────────────────────────────────────────────────────────

const showDebug = ref(false);

// ── MCP panel ─────────────────────────────────────────────────────────

const mcpName = ref("");
const mcpUrl = ref("");
const isAddingServer = ref(false);

const serverEntries = computed(() =>
  Object.entries(mcpState.value.servers)
);
const mcpToolCount = computed(() => mcpState.value.tools.length);

async function handleAddServer() {
  if (!mcpName.value.trim() || !mcpUrl.value.trim()) return;
  isAddingServer.value = true;
  try {
    await agent.value.call("addServer", [
      mcpName.value.trim(),
      mcpUrl.value.trim(),
      window.location.origin
    ]);
    mcpName.value = "";
    mcpUrl.value = "";
  } catch (e) {
    console.error("Failed to add MCP server:", e);
  } finally {
    isAddingServer.value = false;
  }
}

async function handleRemoveServer(serverId: string) {
  try {
    await agent.value.call("removeServer", [serverId]);
  } catch (e) {
    console.error("Failed to remove MCP server:", e);
  }
}

// ── Input handling ────────────────────────────────────────────────────

function handleSubmit(payload: { text: string }) {
  const text = payload.text?.trim();
  if (!text || isStreaming.value) return;
  sendMessage({ role: "user", parts: [{ type: "text", text }] });
}

function handleSuggestion(prompt: string) {
  if (isStreaming.value) return;
  sendMessage({ role: "user", parts: [{ type: "text", text: prompt }] });
}

// ── Helpers ───────────────────────────────────────────────────────────

const suggestions = [
  "What's the weather in Paris?",
  "What timezone am I in?",
  "Calculate 5000 * 3",
  "Remind me in 5 minutes to take a break"
];

function openOAuthWindow(url: string) {
  window.open(url, "oauth", "width=600,height=800");
}
</script>

<template>
  <Toaster />
  <div class="flex flex-col h-screen bg-background">
    <!-- Header -->
    <header class="px-5 py-4 bg-card border-b border-border">
      <div class="max-w-3xl mx-auto flex items-center justify-between">
        <div class="flex items-center gap-3">
          <h1 class="text-lg font-semibold text-foreground">
            <span class="mr-2">⛅</span>Agent Starter
          </h1>
          <Badge variant="secondary">
            <MessageCircle class="mr-1 size-3" />
            AI Chat
          </Badge>
        </div>
        <div class="flex items-center gap-3">
          <!-- Connection status -->
          <div class="flex items-center gap-1.5">
            <Circle
              :class="connected ? 'text-green-500' : 'text-red-500'"
              class="size-2 fill-current"
            />
            <span class="text-xs text-muted-foreground">
              {{ connected ? "Connected" : "Disconnected" }}
            </span>
          </div>

          <!-- Debug toggle -->
          <div class="flex items-center gap-1.5">
            <Bug class="size-3.5 text-muted-foreground" />
            <Switch
              :checked="showDebug"
              @update:model-value="showDebug = $event"
              aria-label="Toggle debug mode"
            />
          </div>

          <!-- Theme toggle -->
          <Button
            variant="outline"
            size="icon"
            @click="toggleTheme"
            aria-label="Toggle theme"
          >
            <Sun v-if="dark" class="size-4" />
            <Moon v-else class="size-4" />
          </Button>

          <!-- MCP panel -->
          <Popover>
            <PopoverTrigger as-child>
              <Button variant="outline" size="sm">
                <Plug class="size-4 mr-1.5" />
                MCP
                <Badge
                  v-if="mcpToolCount > 0"
                  variant="default"
                  class="ml-1.5"
                >
                  <Wrench class="size-2.5 mr-0.5" />
                  {{ mcpToolCount }}
                </Badge>
              </Button>
            </PopoverTrigger>
            <PopoverContent class="w-96" align="end">
              <div class="space-y-4">
                <!-- Panel Header -->
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <Plug class="size-4 text-primary" />
                    <span class="text-sm font-medium">MCP Servers</span>
                    <Badge
                      v-if="serverEntries.length > 0"
                      variant="secondary"
                    >
                      {{ serverEntries.length }}
                    </Badge>
                  </div>
                </div>

                <!-- Add Server Form -->
                <form
                  @submit.prevent="handleAddServer"
                  class="space-y-2"
                >
                  <Input
                    v-model="mcpName"
                    placeholder="Server name"
                    class="h-8 text-sm"
                  />
                  <div class="flex gap-2">
                    <Input
                      v-model="mcpUrl"
                      placeholder="https://mcp.example.com"
                      class="flex-1 h-8 text-sm font-mono"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      :disabled="
                        isAddingServer ||
                        !mcpName.trim() ||
                        !mcpUrl.trim()
                      "
                    >
                      <Plus class="size-3.5 mr-1" />
                      {{ isAddingServer ? "..." : "Add" }}
                    </Button>
                  </div>
                </form>

                <!-- Server List -->
                <div
                  v-if="serverEntries.length > 0"
                  class="space-y-2 max-h-60 overflow-y-auto"
                >
                  <div
                    v-for="[id, server] in serverEntries"
                    :key="id"
                    class="flex items-start justify-between p-2.5 rounded-lg border"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-2">
                        <span
                          class="text-sm font-medium truncate"
                        >
                          {{ server.name }}
                        </span>
                        <Badge
                          :variant="
                            server.state === 'ready'
                              ? 'default'
                              : server.state === 'failed'
                                ? 'destructive'
                                : 'secondary'
                          "
                        >
                          {{ server.state }}
                        </Badge>
                      </div>
                      <span
                        class="text-xs font-mono text-muted-foreground truncate block mt-0.5"
                      >
                        {{ server.server_url }}
                      </span>
                      <span
                        v-if="
                          server.state === 'failed' && server.error
                        "
                        class="text-xs text-destructive block mt-0.5"
                      >
                        {{ server.error }}
                      </span>
                    </div>
                    <div
                      class="flex items-center gap-1 shrink-0 ml-2"
                    >
                      <Button
                        v-if="
                          server.state === 'authenticating' &&
                          server.auth_url
                        "
                        size="sm"
                        @click="
                          openOAuthWindow(server.auth_url as string)
                        "
                      >
                        <LogIn class="size-3 mr-1" />
                        Auth
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        class="size-7"
                        @click="handleRemoveServer(id)"
                      >
                        <Trash2 class="size-3" />
                      </Button>
                    </div>
                  </div>
                </div>

                <!-- Tool Summary -->
                <div
                  v-if="mcpToolCount > 0"
                  class="pt-2 border-t"
                >
                  <div class="flex items-center gap-2">
                    <Wrench
                      class="size-3.5 text-muted-foreground"
                    />
                    <span class="text-xs text-muted-foreground">
                      {{ mcpToolCount }} tool{{
                        mcpToolCount !== 1 ? "s" : ""
                      }}
                      available from MCP servers
                    </span>
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <!-- Clear history -->
          <Button variant="outline" size="sm" @click="clearHistory">
            <Trash2 class="size-4 mr-1.5" />
            Clear
          </Button>
        </div>
      </div>
    </header>

    <!-- Messages -->
    <Conversation class="flex-1 min-h-0">
      <ConversationContent>
        <!-- Empty state -->
        <div
          v-if="messages.length === 0"
          class="flex flex-col items-center justify-center h-full gap-4 text-center px-4"
        >
          <MessageCircle class="size-8 text-muted-foreground" />
          <div>
            <h2 class="text-lg font-medium">Start a conversation</h2>
          </div>
          <div class="flex flex-wrap justify-center gap-2">
            <Button
              v-for="prompt in suggestions"
              :key="prompt"
              variant="outline"
              size="sm"
              :disabled="isStreaming"
              @click="handleSuggestion(prompt)"
            >
              {{ prompt }}
            </Button>
          </div>
        </div>

        <!-- Message list -->
        <div class="max-w-3xl mx-auto w-full space-y-5">
          <div
            v-for="message in messages"
            :key="message.id"
            class="space-y-2"
          >
            <!-- Debug JSON -->
            <pre
              v-if="showDebug"
              class="text-[11px] text-muted-foreground bg-muted rounded-lg p-3 overflow-auto max-h-64"
            >{{ JSON.stringify(message, null, 2) }}</pre>

            <!-- Tool parts -->
            <template
              v-for="part in message.parts.filter(isToolUIPart)"
              :key="(part as any).toolCallId"
            >
              <!-- Completed tool -->
              <Tool
                v-if="(part as any).state === 'output-available'"
              >
                <ToolHeader
                  :type="part.type as any"
                  :state="(part as any).state"
                  :tool-name="(part as any).toolName ?? getToolName(part)"
                />
                <ToolContent>
                  <ToolOutput
                    :output="(part as any).output"
                    :error-text="(part as any).errorText"
                  />
                </ToolContent>
              </Tool>

              <!-- Needs approval -->
              <div
                v-else-if="
                  'approval' in part &&
                  (part as any).state === 'approval-requested'
                "
                class="rounded-xl border-2 border-yellow-500/50 p-4 space-y-3"
              >
                <div class="flex items-center gap-2">
                  <Wrench class="size-3.5 text-yellow-500" />
                  <span class="text-sm font-medium">
                    Approval needed: {{ getToolName(part) }}
                  </span>
                </div>
                <pre
                  class="text-xs text-muted-foreground font-mono"
                >{{ JSON.stringify((part as any).input, null, 2) }}</pre>
                <div class="flex gap-2">
                  <Button
                    size="sm"
                    @click="
                      addToolApprovalResponse({
                        id: ((part as any).approval as { id?: string })
                          ?.id!,
                        approved: true
                      })
                    "
                  >
                    <CheckCircle class="size-3.5 mr-1" />
                    Approve
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    @click="
                      addToolApprovalResponse({
                        id: ((part as any).approval as { id?: string })
                          ?.id!,
                        approved: false
                      })
                    "
                  >
                    <XCircle class="size-3.5 mr-1" />
                    Reject
                  </Button>
                </div>
              </div>

              <!-- Rejected -->
              <Tool
                v-else-if="
                  (part as any).state === 'output-denied' ||
                  ('approval' in part &&
                    ((part as any).approval as { approved?: boolean })
                      ?.approved === false)
                "
              >
                <ToolHeader
                  :type="part.type as any"
                  :state="(part as any).state"
                  :tool-name="(part as any).toolName ?? getToolName(part)"
                />
              </Tool>

              <!-- Executing -->
              <Tool
                v-else-if="
                  (part as any).state === 'input-available' ||
                  (part as any).state === 'input-streaming'
                "
              >
                <ToolHeader
                  :type="part.type as any"
                  :state="(part as any).state"
                  :tool-name="(part as any).toolName ?? getToolName(part)"
                />
              </Tool>
            </template>

            <!-- Reasoning parts -->
            <template
              v-for="(part, i) in message.parts.filter(
                (p: UIMessage['parts'][number]) =>
                  p.type === 'reasoning' &&
                  (p as { text?: string }).text?.trim()
              )"
              :key="`reasoning-${i}`"
            >
              <Reasoning
                :is-streaming="
                  (part as any).state === 'streaming' && isStreaming
                "
              >
                <ReasoningTrigger />
                <ReasoningContent
                  :content="(part as { text: string }).text"
                />
              </Reasoning>
            </template>

            <!-- Text parts -->
            <template
              v-for="(part, i) in message.parts.filter(
                (p: UIMessage['parts'][number]) => p.type === 'text'
              )"
              :key="`text-${i}`"
            >
              <template
                v-if="(part as { text: string }).text"
              >
                <Message :from="message.role">
                  <MessageContent>
                    <MessageResponse
                      v-if="message.role === 'assistant'"
                      :content="(part as { text: string }).text"
                    />
                    <template v-else>
                      {{ (part as { text: string }).text }}
                    </template>
                  </MessageContent>
                </Message>
              </template>
            </template>
          </div>

          <!-- Loading indicator -->
          <div v-if="status === 'submitted'" class="flex justify-start">
            <Loader />
          </div>
        </div>
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>

    <!-- Input -->
    <div class="border-t bg-card">
      <div class="max-w-3xl mx-auto px-5 py-4">
        <PromptInput
          @submit="handleSubmit"
          :disabled="!connected || isStreaming"
        >
          <PromptInputBody>
            <PromptInputTextarea
              placeholder="Send a message..."
              :disabled="!connected || isStreaming"
            />
          </PromptInputBody>
          <PromptInputFooter>
            <div class="flex-1" />
            <PromptInputSubmit
              v-if="!isStreaming"
              :status="status as any"
            />
            <Button
              v-else
              variant="outline"
              size="icon"
              class="size-8"
              @click="stop"
              aria-label="Stop generation"
            >
              <X class="size-4" />
            </Button>
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  </div>
</template>
