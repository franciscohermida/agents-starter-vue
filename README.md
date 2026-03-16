# Agents Starter — Vue Port

Vue port of Cloudflare's [agents-starter](https://github.com/cloudflare/agents-starter) (originally React + Kumo). AI-assisted conversion — so you don't have to do it yourself.

Same server, same agent protocol, same features — just Vue on the frontend.

## What changed from the original

The server (`src/server.ts`) is **identical** — no changes needed. The entire conversion is client-side:

| React (original) | Vue (this repo) | Why |
|---|---|---|
| `@cloudflare/kumo` | [shadcn-vue](https://shadcn-vue.com) | Kumo is React-only. shadcn-vue gives us the same primitives (Button, Badge, Switch, Popover, Input) built on reka-ui |
| `streamdown` | [ai-elements-vue](https://www.ai-elements-vue.com) | Vue port of AI chat primitives — Conversation, Message, PromptInput, Reasoning, Tool components with streaming markdown built in |
| `@phosphor-icons/react` | `lucide-vue-next` | Icon library swap |
| `@cloudflare/kumo/toast` | `vue-sonner` | Toast notifications |
| `useAgent` from `agents/react` | Custom `useAgent` composable | `agents/react` is React-only. We wrote a Vue composable wrapping `AgentClient` from `agents/client` |
| `useAgentChat` from `@cloudflare/ai-chat/react` | Custom `useAgentChat` composable | Uses `Chat` from `@ai-sdk/vue` with a custom `WebSocketChatTransport` that speaks the CF agent protocol |
| `@vitejs/plugin-react` (SWC) | `@rollup/plugin-swc` | TC39 decorators (`@callable()`) need SWC to lower — Vite's Oxc doesn't support them yet. Filtered to only process `.ts` files containing `@callable` |

## Key packages

- **`@ai-sdk/vue`** — Vercel AI SDK's Vue bindings. Provides the `Chat` class for managing message state, streaming, tool results. The React version uses `@ai-sdk/react` under the hood via `@cloudflare/ai-chat/react` — we use the Vue equivalent directly
- **`shadcn-vue`** — UI components (copy-pasted into `src/components/ui/`). Built on reka-ui headless primitives + Tailwind
- **`ai-elements-vue`** — AI chat UI primitives (copy-pasted into `src/components/ai-elements/`). Conversation scroll management, message bubbles, streaming markdown, tool displays, prompt input with submit handling
- **`@rollup/plugin-swc`** — decorator transform. The `agents` SDK uses TC39 decorators for `@callable()`. Neither esbuild nor Oxc can lower these yet — SWC can. We use Vite's `withFilter` to only run SWC on files that need it
- **`vue-sonner`** — toast notifications for scheduled task completions
- **`agents/client`** — the framework-agnostic `AgentClient` (WebSocket connection to CF agents). The React hook wraps this; our Vue composable does the same

## Custom composables

Since `agents/react` and `@cloudflare/ai-chat/react` don't have Vue equivalents, we wrote:

- **`src/composables/useAgent.ts`** — wraps `AgentClient`, exposes reactive `connected` state, intercepts MCP server updates
- **`src/composables/useAgentChat.ts`** — wires `@ai-sdk/vue`'s `Chat` to the agent WebSocket via custom transport. Handles message streaming, tool calls, approvals, history clear, stream resumption across tabs
- **`src/composables/ws-chat-transport.ts`** — `ChatTransport` implementation that sends/receives over WebSocket instead of HTTP (the CF agent protocol)
- **`src/composables/message-builder.ts`** — parses streaming chunks into `UIMessage` parts (text, reasoning, tool states, files, sources)
- **`src/composables/chat-types.ts`** — message type enum matching the CF agent protocol

## Project structure

```
src/
  server.ts                    # Chat agent (unchanged from original)
  App.vue                      # Chat UI
  client.ts                    # Vue entry point
  styles.css                   # Tailwind + shadcn-vue theme
  composables/                 # Vue composables (agent + chat)
  components/ui/               # shadcn-vue components
  components/ai-elements/      # ai-elements-vue components
```

## Quick start

```bash
git clone https://github.com/anthropic-engineering/agents-starter-vue
cd agents-starter-vue
pnpm install
pnpm dev
```

Open http://localhost:5173

Try:
- **"What's the weather in Paris?"** — server-side tool
- **"What timezone am I in?"** — client-side tool (browser answers)
- **"Calculate 5000 * 3"** — approval tool (asks before running)
- **"Remind me in 5 minutes to take a break"** — scheduling + toast notification

## Decorator gotcha

The `agents` SDK uses TC39 decorators (`@callable()`). Vite 8's Oxc transformer [does not support lowering native decorators](https://main.vite.dev/guide/migration#javascript-transforms-by-oxc). We use `@rollup/plugin-swc` with `withFilter` to only SWC-transform server files that contain decorators:

```ts
withFilter(
  swc({
    swc: {
      jsc: {
        parser: { syntax: "typescript", decorators: true },
        transform: { decoratorVersion: "2022-03" },
      },
    },
  }),
  { transform: { id: /\.ts$/, code: "@callable" } },
),
```

## Deploy

```bash
pnpm run deploy
```

## Credits

- Original: [cloudflare/agents-starter](https://github.com/cloudflare/agents-starter)
- Port assisted by Claude Code

## License

MIT
