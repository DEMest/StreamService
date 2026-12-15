export function studioAssistantConfigured(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}
