import test from 'node:test'
import assert from 'node:assert/strict'
import { execute, history } from '../src/chat.ts'
import { chatRoute } from '../worker/routes/chat.ts'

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

test('WorkerはToolのみの応答に回答を補い、今回の操作だけを返す', async () => {
  const AI = { run: async (_, input) => input.tools ? {
    choices: [{ message: { tool_calls: [{ function: { name: 'check_card', arguments: '{"itemId":"milk"}' } }] } }],
  } : { response: '牛乳をチェックします。' } }
  const response = await chatRoute.request('http://localhost/chat', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳をチェック') }),
  }, { AI })
  const data = await response.json()
  assert.equal(data.reply, '牛乳をチェックします。')
  assert.equal(data.toolCalls[0].arguments.itemId, 'milk')
})

test('牛乳とパンの指示でAIが食パンだけを返しても両方の状態を表示する', async () => {
  const lists = [{ ...board.lists[0], items: [board.lists[0].items[0], { id: 'bread', name: '食パン' }] }]
  const AI = { run: async () => ({ response: '食パンのカードを確認します', tool_calls: [check('bread')] }) }
  for (const checkedItems of [{}, { milk: true }]) {
    const state = { ...board, lists, checkedItems }
    const response = await chatRoute.request('http://localhost/chat', {
      method: 'POST', body: JSON.stringify({ ...state, messages: history([], '牛乳とパンをチェックしてよ') }),
    }, { AI })
    const { results, checkedItems: next } = execute(state, await response.json())
    assert.deepEqual(next, { milk: true, bread: true })
    assert.deepEqual(results.map(r => r.name), ['牛乳', '食パン'])
    assert.equal(results[0].status, checkedItems.milk ? 'unchanged' : 'applied')
  }
})

test('複数指定で未解決の品がある場合は一部だけチェックしない', async () => {
  const AI = { run: async () => ({ response: '牛乳をチェックします', tool_calls: [check('milk')] }) }
  const response = await chatRoute.request('http://localhost/chat', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳と洗剤をチェックして') }),
  }, { AI })
  const result = await response.json()
  assert.deepEqual(result.toolCalls, [])
  assert.match(result.reply, /洗剤/)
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
  const AI = { run: async (_, input) => input.tools
    ? { tool_calls: [check('milk')] } : { response: '牛乳をチェックします。' } }
  const response = await chatRoute.request('http://localhost/chat?requestId=123-456', {
    method: 'POST', body: JSON.stringify({ ...board, messages: history([], '牛乳をチェック test-secret') }),
  }, { AI, LOCAL_AI_TOKEN: 'test-secret' })
  const result = await response.json()
  const entries = log.mock.calls.map(call => call.arguments)
  for (const [event, value] of [
    ['conversation', '牛乳をチェック [redacted]'],
    ['inference response', 'check_card'],
    ['generated reply', '牛乳をチェックします。'],
    ['response', result.toolCalls[0].callId],
  ]) {
    const [, json] = entries.find(([label]) => label === '[chat] ' + event)
    assert.equal(JSON.parse(json).requestId, '123-456')
    assert.ok(json.includes(value))
    assert.doesNotMatch(json, /test-secret|パン/)
  }
})
