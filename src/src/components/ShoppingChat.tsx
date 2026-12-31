import {
  AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive,
  useAuiState, useExternalStoreRuntime, type ThreadMessageLike,
} from '@assistant-ui/react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faArrowUp, faBasketShopping, faCheck, faPlus, faSquare } from '@fortawesome/free-solid-svg-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { execute, history, type Board, type Turn } from '../chat'

type Props = {
  board: Board
  endpoint: string
  apply: (next: ReturnType<typeof execute>) => void
  saving: string
  retry: () => void
  visible: boolean
}

function UserMessage() {
  return <MessagePrimitive.Root className="chat-user"><MessagePrimitive.Parts /></MessagePrimitive.Root>
}

function AssistantMessage() {
  const results = useAuiState(s => s.message.metadata.custom?.results) as Turn['results'] | undefined
  return <MessagePrimitive.Root className="chat-answer">
    <MessagePrimitive.Parts />
    {!!results?.length && <ul>{results.map(result =>
      <li key={result.callId}>
        <FontAwesomeIcon icon={faCheck} />
        <strong>{result.name}</strong><span>{result.detail}</span>
      </li>)}</ul>}
  </MessagePrimitive.Root>
}

const REQUEST_TIMEOUT_SECONDS = 120
const convertMessage = (message: ThreadMessageLike) => message

export function ShoppingChat({ board, endpoint, apply, saving, retry, visible }: Props) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const snapshot = JSON.stringify(board)
  const latest = useRef(snapshot)
  useEffect(() => { latest.current = snapshot }, [snapshot])
  const messages = useMemo(() => {
    const list: ThreadMessageLike[] = []
    turns.forEach((turn, i) => {
      list.push({ id: `user-${i}`, role: 'user', content: turn.text },
        { id: `reply-${i}`, role: 'assistant', content: turn.reply, metadata: { custom: { results: turn.results } } })
    })
    if (pending) list.push({ id: `user-${turns.length}`, role: 'user', content: pending })
    return list
  }, [turns, pending])

  const runtime = useExternalStoreRuntime({
    messages, convertMessage, isRunning: !!pending,
    onNew: async message => {
      const input = message.content.filter(part => part.type === 'text').map(part => part.text).join('').trim()
      if (input) await send(input)
    },
    onCancel: async () => {
      request.current?.abort()
      request.current = null
      setPending('')
      runtime.thread.composer.setText(pending)
    },
  })

  function reset() {
    request.current?.abort()
    request.current = null
    setTurns([])
    setPending('')
    setError('')
    runtime.thread.composer.setText('')
  }

  async function send(input: string) {
    if (request.current || saving) {
      runtime.thread.composer.setText(input)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setPending(input)
    setError('')
    const requestId = crypto.getRandomValues(new Uint32Array(2)).join('-')
    const started = performance.now()
    let stage = 'リクエスト準備'
    let status: number | undefined
    const timer = setTimeout(
      () => controller.abort(new DOMException(`${REQUEST_TIMEOUT_SECONDS}s`, 'TimeoutError')),
      REQUEST_TIMEOUT_SECONDS * 1000,
    )
    try {
      const body = JSON.stringify({ ...board, messages: history(turns, input) })
      stage = '送信'
      const response = await fetch(`${endpoint}?requestId=${requestId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      })
      status = response.status
      stage = '応答の読み取り'
      if (response.status === 413) throw Error('会話が長すぎます。新しい会話を始めてください。')
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw Error(`チャットの応答を読み取れませんでした（HTTP ${response.status}）。`)
      }
      const answer = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) {
        stage = answer.stage || 'Worker'
        throw Error(answer.error || '送信できませんでした。')
      }
      stage = 'カードの更新'
      if (snapshot !== latest.current) throw Error('リストが更新されました。もう一度送信してください。')
      const next = execute(board, answer)
      if (next.results.some(result => result.status === 'applied')) apply(next)
      setTurns([...turns, { ...answer, text: input, results: next.results }])
    } catch (e) {
      if (request.current !== controller) return
      console.error('[chat] request failed', {
        requestId, endpoint, stage, status, elapsedMs: Math.round(performance.now() - started),
      }, e)
      const detail = controller.signal.aborted ? `${REQUEST_TIMEOUT_SECONDS}秒でタイムアウトしました。`
        : e instanceof Error && /[ぁ-龯]/.test(e.message) ? e.message
        : stage === '送信' ? '応答を受信できませんでした。' : '処理に失敗しました。'
      setError(`${stage}：${detail}（ID ${requestId}）`)
      runtime.thread.composer.setText(input)
    } finally {
      clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        setPending('')
      }
    }
  }

  if (!visible) return null
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadPrimitive.Root className="chat" aria-label="買い物チャット">
      <header>
        <strong>買い物チャット</strong>
        <button onClick={reset}><FontAwesomeIcon icon={faPlus} /> 新しい会話</button>
      </header>
      <ThreadPrimitive.Viewport className="chat-log" role="log">
        <ThreadPrimitive.Empty>
          <div className="chat-intro">
            <FontAwesomeIcon icon={faBasketShopping} />
            <h2>何をチェックしますか？</h2>
            <p>カードの追加やチェックができます。</p>
            {['牛乳とパンをチェックして', '豆乳のカードを追加して'].map(example =>
              <ThreadPrimitive.Suggestion key={example} prompt={example} send={false}>
                {example}
              </ThreadPrimitive.Suggestion>)}
          </div>
        </ThreadPrimitive.Empty>
        <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
        {pending && <p className="chat-pending">確認しています…</p>}
        {error && <p role="alert">{error}</p>}
      </ThreadPrimitive.Viewport>
      {saving === 'failed' && <button onClick={retry}>保存できませんでした。保存を再試行</button>}
      {saving === 'saving' && <small>保存中…</small>}
      <ComposerPrimitive.Root>
        <ComposerPrimitive.Input aria-label="チャットの入力" placeholder="メッセージを入力"
          maxLength={1000} maxRows={5} disabled={!!pending} submitMode={saving ? 'none' : 'enter'}
          unstable_insertNewlineOnTouchEnter />
        {pending
          ? <ComposerPrimitive.Cancel aria-label="停止"><FontAwesomeIcon icon={faSquare} /></ComposerPrimitive.Cancel>
          : <ComposerPrimitive.Send aria-label="送信" disabled={!!saving || undefined}><FontAwesomeIcon icon={faArrowUp} /></ComposerPrimitive.Send>}
      </ComposerPrimitive.Root>
    </ThreadPrimitive.Root>
  </AssistantRuntimeProvider>
}
