export const geminiExtensionSource = String.raw`
// Pi のツール実行と承認はそのまま使い、Google への送信は K3 の既存セッションに限定する。
if (process.env.K3_PI_GEMINI === "1") {
  const { createAssistantMessageEventStream, getCurrentSystemPrompt, getCurrentTools } =
    await import("@earendil-works/pi-ai");
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  pi.registerProvider("k3-gemini", {
    name: "Gemini Web",
    api: "k3-gemini",
    apiKey: "k3-managed",
    baseUrl: "https://gemini.google.com",
    models: [{ type: "chat", id: "auto", name: "Gemini Web", reasoning: false, input: ["text"],
      cost, contextWindow: 24000, maxTokens: 8192 }],
    streamSimple(model, context, options = {}) {
      const stream = createAssistantMessageEventStream();
      const message = {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        timestamp: Date.now(), content: [], stopReason: "stop",
        usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } },
      };
      void (async () => {
        try {
          if (!endpoint || !token) throw new Error("K3 Code の接続がありません。");
          await ensureStarted();
          const tools = getCurrentTools(context.messages).filter(tool =>
            ["read","write","edit","bash","ls","find","grep"].includes(tool.name));
          const rules = "ローカル操作が必要な場合だけ、次の形式の JSON オブジェクトを1つだけ返す。説明やコードフェンスは付けない。{\"tool\":\"ツール名\",\"arguments\":{}} 実行結果は次のターンで渡される。操作が不要な場合は通常の文章で答える。利用可能なツール " + JSON.stringify(tools);
          const history = context.messages.filter(item => item.role !== "system").map(item => ({
            role: item.role, name: item.toolName, content: item.content,
          }));
          const prompt = JSON.stringify(history);
          const system = getCurrentSystemPrompt(context.messages) + "\n" + rules;
          if (prompt.length + system.length > 99000) throw new Error("context_length_exceeded");
          const request = { op: "ask", chat: true, model: "auto", prompt: system + "\n" + prompt };
          const operation = await options.onPayload?.(request, model) ?? request;
          stream.push({ type: "start", partial: message });
          const response = await client.callTool("t3_gemini", { operation }, options.signal);
          const data = response?.structuredContent ?? JSON.parse(mcpModelContent(response)[0].text);
          if (data.kind !== "gemini" || !data.text) throw new Error("Gemini 管理でサインインと利用許可を確認してください。");
          await options.onProviderStreamEvent?.(data, model);
          const text = data.text.trim();
          let call;
          if (text.startsWith("{")) {
            try { call = JSON.parse(text); } catch { /* 通常の回答 */ }
          }
          if (call && tools.some(tool => tool.name === call.tool) && call.arguments &&
              typeof call.arguments === "object" && !Array.isArray(call.arguments) &&
              Object.keys(call).length === 2) {
            const toolCall = { type: "toolCall", id: NodeCrypto.randomUUID(), name: call.tool, arguments: call.arguments };
            message.content.push(toolCall);
            stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
            stream.push({ type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(call.arguments), partial: message });
            stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial: message });
            message.stopReason = "toolUse";
          } else {
            message.content.push({ type: "text", text });
            stream.push({ type: "text_start", contentIndex: 0, partial: message });
            stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: message });
            stream.push({ type: "text_end", contentIndex: 0, content: text, partial: message });
          }
          message.usage.input = Math.ceil(request.prompt.length / 3);
          message.usage.output = Math.ceil(text.length / 3);
          message.usage.totalTokens = message.usage.input + message.usage.output;
          stream.push({ type: "done", reason: message.stopReason, message });
        } catch (cause) {
          message.stopReason = options.signal?.aborted ? "aborted" : "error";
          message.errorMessage = cause instanceof Error ? cause.message : "Gemini Web";
          stream.push({ type: "error", reason: message.stopReason, error: message });
        } finally {
          stream.end();
        }
      })();
      return stream;
    },
  });
}
`;
