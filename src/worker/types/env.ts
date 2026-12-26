export type WorkerEnv = {
  Bindings: {
    ASSETS: Fetcher
    DB?: D1Database
    LOCAL_AI_TOKEN?: string
    LOCAL_AI_ACCOUNT?: string
    CHAT_DISABLED?: string
    AI_MODEL?: string
    AI?: { run(model: string, input: unknown): Promise<unknown> }
    CHAT_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> }
  }
}
