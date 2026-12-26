import type { BoardColumn, CheckedItems } from './types/board.ts'

export type Board = { lists: BoardColumn[], checkedItems: CheckedItems, basketItems: CheckedItems }
export type Call = { callId: string } & (
  | { name: 'check_card', arguments: { itemId: string } }
  | { name: 'add_card', arguments: { listId: string, name: string, check: boolean } }
)
export type Reply = { reply: string, toolCalls: Call[] }
export type Result = { callId: string, itemId: string, name: string, status: 'applied' | 'unchanged', detail: string }
export type Turn = Reply & { text: string, results: Result[] }

export function history(turns: Turn[], text: string) {
  return [...turns.flatMap(turn => [
    { role: 'user', content: turn.text },
    { role: 'assistant', content: turn.reply, toolCalls: turn.toolCalls },
    ...turn.results.map(result => ({ role: 'tool', ...result })),
  ]), { role: 'user', content: text }]
}

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()

// Validate the whole batch before committing anything to React.
export function execute(board: Board, response: Reply) {
  if (typeof response.reply !== 'string' || !Array.isArray(response.toolCalls) ||
      (!response.reply.trim() && !response.toolCalls.length) || response.toolCalls.length > 50) throw Error('Invalid reply')
  let lists = board.lists
  const checkedItems = { ...board.checkedItems }
  const items = lists.flatMap(list => list.items)
  const ids = new Set<string>()
  const results = response.toolCalls.map((call): Result => {
    const { callId, arguments: args } = call
    if (!callId || typeof callId !== 'string' || ids.has(callId)) throw Error('Invalid call')
    ids.add(callId)
    if (call.name === 'check_card' && 'itemId' in args && Object.keys(args).length === 1) {
      const item = items.find(i => i.id === args.itemId)
      if (!item) throw Error('Unknown item')
      const inBasket = board.basketItems[item.id] === true
      const done = inBasket || checkedItems[item.id] === true
      if (!done) checkedItems[item.id] = true
      return { callId, itemId: item.id, name: item.name, status: done ? 'unchanged' : 'applied',
        detail: inBasket ? 'カゴに入っています' : done ? 'チェック済みです' : 'チェックしました' }
    }
    if (call.name !== 'add_card' || !('name' in args) || Object.keys(args).length !== 3 ||
        typeof args.name !== 'string' || !args.name.trim() || args.name.length > 100 ||
        typeof args.check !== 'boolean' || !lists.some(list => list.id === args.listId) ||
        items.some(i => normalize(i.name) === normalize(args.name))) throw Error('Invalid card')
    const item = { id: crypto.randomUUID(), name: args.name.trim() }
    items.push(item)
    lists = lists.map(list => list.id === args.listId ? { ...list, items: [...list.items, item] } : list)
    if (args.check) checkedItems[item.id] = true
    return { callId, itemId: item.id, name: item.name, status: 'applied',
      detail: args.check ? '追加してチェックしました' : '追加しました' }
  })
  return { lists, checkedItems, results }
}
