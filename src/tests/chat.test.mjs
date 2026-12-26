import test from 'node:test'
import assert from 'node:assert/strict'
import { execute, history } from '../src/chat.ts'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

// Node's test runner doesn't apply Vite's ?raw transform.
const loader = registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.md?raw')) return nextLoad(url, context)
    const text = readFileSync(new URL(url), 'utf8')
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(text)}` }
  },
})
const { chatRoute } = await import('../worker/routes/chat.ts')
loader.deregister()

const board = {
  lists: [{ id: 'food', title: '食品', items: [{ id: 'milk', name: '牛乳' }, { id: 'bread', name: 'パン' }] }],
  checkedItems: {}, basketItems: {},
}
const check = itemId => ({ callId: itemId, name: 'check_card', arguments: { itemId } })
const add = { callId: 'add', name: 'add_card', arguments: { listId: 'food', name: '豆乳', check: false } }
const answer = (...toolCalls) => ({ reply: '操作します', toolCalls })

test('既存カードはチェックする。カゴ内やチェック済みのカードは解除しない', () => {
  const reply = answer(check('milk'), check('bread'))
  const first = execute(board, reply)
  assert.deepEqual(first.checkedItems, { milk: true, bread: true })
  const repeat = execute({ ...first, basketItems: { bread: true } }, reply)
  assert.deepEqual(repeat.results.map(r => r.status), ['unchanged', 'unchanged'])
  assert.deepEqual(repeat.checkedItems, first.checkedItems)
})

test('作成結果のIDを会話に引き継ぐ。重複作成は拒否する', () => {
  const reply = answer(add)
  const next = execute(board, reply)
  const id = next.lists[0].items.at(-1).id
  assert.deepEqual(next.checkedItems, {})
  const messages = history([{ ...reply, text: '豆乳を追加', results: next.results }], 'それもチェック')
  assert.equal(messages[2].itemId, id)
  assert.throws(() => execute({ ...board, ...next }, reply))
  assert.equal(history([], '新規').length, 1)
})

test('不正な呼び出しの混在時は一切変更しない', () => {
  for (const invalid of [check('unknown'), { ...add, name: 'delete_card' }, { ...add, arguments: {} }]) {
    assert.throws(() => execute(board, answer(check('milk'), invalid)))
  }
  assert.deepEqual(board.checkedItems, {})
})

test('ToolのみならAIに回答を求め、返された文面をそのまま使う', async t => {
  const AI = { run: t.mock.fn(async (_, input) => input.tools ? {
    choices: [{ message: { tool_calls: [{ function: { name: 'check_card', arguments: '{"itemId":"milk"}' } }] } }],
  } : { response: '牛乳にチェックを入れますね。' }) }
  const response = await chatRoute.request('http://localhost/chat', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳をチェック') }),
  }, { AI })
  const data = await response.json()
  assert.equal(AI.run.mock.callCount(), 2)
  const followUp = AI.run.mock.calls[1].arguments[1]
  assert.equal(followUp.tools, undefined)
  for (const call of AI.run.mock.calls) assert.equal(call.arguments[1].max_tokens, 2048)
  assert.deepEqual(JSON.parse(followUp.messages[1].content).plannedTools, [
    { operation: 'check_card', name: '牛乳', alreadySelected: false, check: true },
  ])
  assert.equal(data.reply, '牛乳にチェックを入れますね。')
  assert.equal(data.toolCalls[0].arguments.itemId, 'milk')
})

test('モデルが1品だけ選んでもアプリ側で操作や聞き返しを補わない', async t => {
  const AI = { run: t.mock.fn(async () => ({ response: '牛乳に印をつけます。', tool_calls: [check('milk')] })) }
  const response = await chatRoute.request('http://localhost/chat', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳とパンをチェックして') }),
  }, { AI })
  const data = await response.json()
  assert.equal(AI.run.mock.callCount(), 1)
  assert.equal(data.reply, '牛乳に印をつけます。')
  assert.deepEqual(data.toolCalls.map(call => call.arguments.itemId), ['milk'])
})

test('再推論でも本文が空なら回答を捏造せず最初のToolだけを残す', async () => {
  const AI = { run: async (_, input) => ({ tool_calls: [check(input.tools ? 'milk' : 'bread')] }) }
  const response = await chatRoute.request('http://localhost/chat', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳をチェックして') }),
  }, { AI })
  const data = await response.json()
  assert.equal(data.reply, '')
  assert.deepEqual(execute(board, data).checkedItems, { milk: true })
})

test('AI例外をリクエストIDとスタック付きで記録し、トークンを伏せる', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const AI = { run: async () => { throw new Error('upstream failed test-secret') } }
  const response = await chatRoute.request('http://localhost/chat?requestId=123-456', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], 'テスト') }),
  }, { AI, LOCAL_AI_TOKEN: 'test-secret' })
  assert.equal(response.status, 502)
  const data = await response.json()
  assert.equal(data.requestId, '123-456')
  assert.equal(data.stage, 'AI推論')
  const logs = JSON.stringify(log.mock.calls.map(call => call.arguments))
  assert.match(logs, /123-456/)
  assert.match(logs, /upstream failed/)
  assert.match(logs, /chat.test.mjs/)
  assert.doesNotMatch(logs, /test-secret/)
})

test('ローカルの会話・Tool・生成回答・最終応答を同じIDで記録する', async t => {
  const log = t.mock.method(console, 'info', () => {})
  const AI = { run: async (_, input) => input.tools ? { tool_calls: [check('milk')] } : { response: '牛乳をチェックします。' } }
  const response = await chatRoute.request('http://localhost/chat?requestId=123-456', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳をチェック test-secret') }),
  }, { AI, LOCAL_AI_TOKEN: 'test-secret' })
  const result = await response.json()
  const entries = log.mock.calls.map(call => call.arguments)
  for (const [event, value] of [
    ['conversation', '牛乳をチェック [redacted]'],
    ['inference response', 'check_card'],
    ['reply inference response', '牛乳をチェックします。'],
    ['response', result.toolCalls[0].callId],
  ]) {
    const [, json] = entries.find(([label]) => label === '[chat] ' + event)
    assert.equal(JSON.parse(json).requestId, '123-456')
    assert.ok(json.includes(value))
    assert.doesNotMatch(json, /test-secret|パン/)
  }
})

test('AI_MODELを推論に使い、空なら既定のモデルに戻す', async t => {
  for (const AI_MODEL of ['@cf/test/example', '']) {
    const AI = { run: t.mock.fn(async () => ({ response: 'こんにちは' })) }
    const response = await chatRoute.request('http://localhost/chat', {
      method: 'POST', body: JSON.stringify({ ...board, messages: history([], 'こんにちは') }),
    }, { AI, AI_MODEL })
    assert.equal(response.status, 200)
    assert.equal(AI.run.mock.calls[0].arguments[0], AI_MODEL || '@cf/qwen/qwen3.8-27b')
  }
})

test('Gemmaの連結されたチェック引数を分離し、不正な末尾は全体を拒否する', async t => {
  t.mock.method(console, 'error', () => {})
  const request = raw => chatRoute.request('http://localhost/chat', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳とパンをチェックして') }),
  }, {
    AI_MODEL: '@cf/google/gemma-4-26b-a4b-it',
    AI: { run: async () => ({ response: '確認します', tool_calls: [{ name: 'check_card', arguments: raw }] }) },
  })
  const args = '{"itemId": "milk"}{"itemId": "bread"}'
  const reply = await (await request(args)).json()
  assert.deepEqual(execute(board, reply).checkedItems, { milk: true, bread: true })
  assert.equal((await request(args + 'invalid')).status, 502)
  assert.equal((await request(args + '{"itemId":"unknown"}')).status, 502)
})
