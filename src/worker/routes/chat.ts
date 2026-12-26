import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { execute, type Board, type Reply } from '../../src/chat.ts'
import chatPrompt from '../prompts/chat.md?raw'
import type { WorkerEnv } from '../types/env'

const getModel = (env: WorkerEnv['Bindings']) => env.AI_MODEL?.trim() || '@cf/qwen/qwen3.8-27b'
const tools = [
  { name: 'check_card', description: '既存カードを買い物対象にする', properties: { itemId: { type: 'string' } } },
  { name: 'add_card', description: '未登録の品を作成。checkは同時チェックの指示がある時だけtrue',
    properties: { listId: { type: 'string' }, name: { type: 'string' }, check: { type: 'boolean' } } },
].map(({ name, description, properties }) => ({
  type: 'function', function: { name, description, parameters: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } },
}))

type Output = { content?: string, tool_calls?: { function?: {name: string, arguments: unknown}, name?: string, arguments?: unknown }[] }
function unpack(raw: unknown) {
  const data = raw as Output & { response?: string, choices?: { message: Output, finish_reason?: string }[], usage?: { completion_tokens?: number } }
  const message = data.choices?.[0]?.message ?? data
  return {
    text: (message.content ?? data.response ?? '').trim(), calls: message.tool_calls ?? [],
    finishReason: data.choices?.[0]?.finish_reason, completionTokens: data.usage?.completion_tokens,
  }
}

// Gemma can concatenate multiple check_card objects in a single arguments string.
function decodeArguments(model: string, name: string | undefined, raw: unknown): unknown[] {
  if (typeof raw !== 'string') return [raw]
  if (model === '@cf/google/gemma-4-26b-a4b-it' && name === 'check_card') {
    const object = /\s*\{\s*"itemId"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*/y
    const args: unknown[] = []
    while (object.lastIndex < raw.length) {
      const match = object.exec(raw)
      if (!match) throw new SyntaxError('Invalid check_card arguments')
      args.push(JSON.parse(match[0]))
    }
    if (args.length) return args
  }
  return [JSON.parse(raw)]
}

type ChatEnv = WorkerEnv & { Variables: { requestId: string, stage: string } }
export const chatRoute = new Hono<ChatEnv>()

function logChat(secret: string | undefined, requestId: string, event: string, payload: unknown) {
  // Only the local REST adapter has a token. Keep production conversations out of logs.
  if (!secret) return
  const json = JSON.stringify({ requestId, payload }, (key, value) =>
    /^(authorization|token|api_key|reasoning|reasoning_content)$/i.test(key) ? undefined : value)
  console.info(`[chat] ${event}`, json.replaceAll(secret, '[redacted]'))
}

chatRoute.use('/chat', async (c, next) => {
  const id = c.req.query('requestId') ?? ''
  const requestId = /^\d{1,10}-\d{1,10}$/.test(id) ? id : crypto.randomUUID()
  c.set('requestId', requestId)
  c.set('stage', '入力の検証')
  const started = Date.now()
  console.info('[chat] received', { requestId })
  await next()
  if (c.env.LOCAL_AI_TOKEN && c.res.headers.get('content-type')?.includes('application/json')) {
    logChat(c.env.LOCAL_AI_TOKEN, requestId, 'response', await c.res.clone().json())
  }
  const info = { requestId, stage: c.get('stage'), status: c.res.status, elapsedMs: Date.now() - started }
  if (c.res.ok) console.info('[chat] completed', info)
  else console.error('[chat] failed', info)
})

chatRoute.onError((error, c) => {
  const requestId = c.get('requestId')
  const stage = c.get('stage')
  const secret = c.env.LOCAL_AI_TOKEN
  const stack = error.stack ?? error.message
  console.error('[chat] exception', { requestId, stage, model: getModel(c.env) },
    secret ? stack.replaceAll(secret, '[redacted]') : stack)
  return c.json({ requestId, stage, error: '処理に失敗しました。変更はありません。' }, 502)
})

chatRoute.post('/chat', bodyLimit({ maxSize: 256 * 1024 }), async c => {
  const model = getModel(c.env)
  const maxTokens = 2048
  const { CHAT_LIMIT, LOCAL_AI_ACCOUNT, LOCAL_AI_TOKEN } = c.env
  const AI = LOCAL_AI_ACCOUNT && LOCAL_AI_TOKEN ? {
    async run(id: string, input: unknown) {
      const url = `https://api.cloudflare.com/client/v4/accounts/${LOCAL_AI_ACCOUNT}/ai/run/${id}`
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${LOCAL_AI_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        redirect: 'manual',
      })
      if (!response.ok) {
        const raw = await response.text()
        let detail = response.statusText
        if (response.headers.get('content-type')?.includes('json')) {
          const { errors } = JSON.parse(raw)
          detail = errors?.map((err: {code: number, message: string}) =>
            `${err.code}: ${err.message}`).join(', ') ?? detail
        }
        throw Error(`Workers AI HTTP ${response.status} ray=${response.headers.get('cf-ray')} ${detail.slice(0, 400)}`)
      }
      return (await response.json() as { result: unknown }).result
    },
  } : c.env.AI
  if (!AI || c.env.CHAT_DISABLED === 'true') return c.json({ error: 'AIが設定されていません。' }, 503)
  c.set('stage', '利用制限の確認')
  const key = c.req.header('cf-connecting-ip') ?? 'local'
  if (CHAT_LIMIT && !(await CHAT_LIMIT.limit({ key })).success)
    return c.json({ error: '少し待ってから送信してください。' }, 429)
  c.set('stage', '入力の検証')
  const data = await c.req.json<Board & {messages: {role:string, content?:string}[]}>().catch(error => {
    console.error('[chat] invalid JSON', c.get('requestId'), error)
    return null
  })
  if (!data || !Array.isArray(data.messages) || !Array.isArray(data.lists) ||
    !data.checkedItems || !data.basketItems || data.messages.at(-1)?.role !== 'user' ||
    typeof data.messages.at(-1)?.content !== 'string' || !data.messages.at(-1)?.content?.trim()) return c.json({ error: '入力を確認してください。' }, 400)
  const { messages, lists, checkedItems, basketItems } = data
  const requestId = c.get('requestId')
  logChat(LOCAL_AI_TOKEN, requestId, 'conversation', messages)
  if (lists.some(list => !list || typeof list.id !== 'string' || typeof list.title !== 'string' ||
    !Array.isArray(list.items) || list.items.some(item => !item || typeof item.name !== 'string' ||
      typeof item.id !== 'string'))) return c.json({ error: 'リストを確認してください。' }, 400)
  const ids = lists.flatMap(list => list.items.map(item => item.id))
  if (new Set(ids).size !== ids.length || new Set(lists.map(list => list.id)).size !== lists.length)
    return c.json({ error: 'リスト内のIDが重複しています。' }, 400)
  const context = JSON.stringify({ messages, lists, checkedItems, basketItems })
  c.set('stage', 'AI推論')
  console.info('[chat] inference started', { requestId, model, maxTokens })
  const result = unpack(await AI.run(model, { max_tokens: maxTokens, tools, messages: [
    { role: 'system', content: chatPrompt.trim() }, { role: 'user', content: context },
  ] }))
  logChat(LOCAL_AI_TOKEN, requestId, 'inference response', result)
  c.set('stage', 'Tool引数の検証')
  const toolCalls = result.calls.flatMap(call => {
    const fn = call.function ?? call
    return decodeArguments(model, fn.name, fn.arguments).map(args => ({
      callId: crypto.randomUUID(), name: fn.name, arguments: args,
    }))
  }) as Reply['toolCalls']
  c.set('stage', '操作内容の検証')
  const response = { reply: result.text, toolCalls }
  const { results } = execute(data, response)
  if (!response.reply && toolCalls.length) {
    c.set('stage', 'AI回答の取得')
    console.info('[chat] reply inference started', { requestId, model })
    const plannedTools = toolCalls.map((call, index) => ({
      operation: call.name,
      name: results[index].name,
      alreadySelected: results[index].status === 'unchanged',
      check: call.name === 'check_card' || call.arguments.check,
    }))
    const followUp = unpack(await AI.run(model, { max_tokens: maxTokens, messages: [
      { role: 'system', content: chatPrompt.trim() },
      { role: 'user', content: JSON.stringify({ plannedTools }) },
    ] }))
    logChat(LOCAL_AI_TOKEN, requestId, 'reply inference response', followUp)
    response.reply = followUp.text
  }
  return c.json(response)
})
