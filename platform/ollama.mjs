const outputSchema = {
  type: "object",
  properties: { hintId: { type: ["string", "null"] } },
  required: ["hintId"],
  additionalProperties: false,
};

export function ollamaModel(model) {
  return async messages => {
    const response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, format: outputSchema, stream: false, options: { temperature: 0 } }),
      signal: AbortSignal.timeout(350),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("model request failed");
    }
    return JSON.parse((await response.json()).message.content);
  };
}
