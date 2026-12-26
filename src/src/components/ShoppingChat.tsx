import { useEffect, useRef, useState } from 'react'
import { execute, history, type Board, type Turn } from '../chat'

type Props = {
  board: Board
  endpoint: string
  apply: (next: ReturnType<typeof execute>) => void
  saving: string
  retry: () => void
  visible: boolean
}

export function ShoppingChat({ board, endpoint, apply, saving, retry, visible }: Props) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const snapshot = JSON.stringify(board)
  const latest = useRef(snapshot)
  useEffect(() => { latest.current = snapshot }, [snapshot])
  useEffect(() => {
    if (visible && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [visible, turns, pending, error, saving])

  function reset() {
    request.current?.abort()
    request.current = null
    setTurns([])
    setPending('')
    setError('')
    setText('')
  }

  async function send() {
    const input = text.trim()
    if (!input || request.current || saving) return
    const controller = new AbortController()
    request.current = controller
    setPending(input)
    setText('')
    setError('')
    const requestId = crypto.getRandomValues(new Uint32Array(2)).join('-')
    const started = performance.now()
    let stage = 'リクエスト準備'
    let status: number | undefined
    const timer = setTimeout(() => controller.abort(new DOMException('45s', 'TimeoutError')), 45000)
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
      const detail = controller.signal.aborted ? '45秒でタイムアウトしました。'
        : e instanceof Error && /[ぁ-龯]/.test(e.message) ? e.message
        : stage === '送信' ? '応答を受信できませんでした。' : '処理に失敗しました。'
      setError(`${stage}：${detail}（ID ${requestId}）`)
      setText(input)
    } finally {
      clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        setPending('')
      }
    }
  }

  if (!visible) return null
  return <section className="chat" aria-label="買い物チャット">
    <header><strong>買い物チャット</strong><button onClick={reset}>新しい会話</button></header>
    <div className="chat-log" ref={log} role="log">
      {!turns.length && !pending && <div className="chat-intro">
        <h2>何をチェックしますか？</h2>
        <p>カードの追加やチェックができます。</p>
        {['牛乳とパンをチェックして', '豆乳のカードを追加して'].map(example =>
          <button key={example} onClick={() => setText(example)}>{example}</button>)}
      </div>}
      {turns.map((turn, index) => <div key={index}>
        <p className="chat-user">{turn.text}</p>
        <div className="chat-answer">{turn.reply}
          {turn.results.map(result => <div key={result.callId}>{result.name} · {result.detail}</div>)}
        </div>
      </div>)}
      {pending && <><p className="chat-user">{pending}</p><p>確認しています…</p></>}
      {error && <p role="alert">{error}</p>}
    </div>
    <form onSubmit={event => { event.preventDefault(); void send() }}>
      <input aria-label="チャットの入力" placeholder="カードの追加やチェックを指示" maxLength={1000}
        value={text} disabled={!!pending} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault() }} />
      <button disabled={!text.trim() || !!pending || !!saving}>送信</button>
    </form>
    {saving === 'failed' && <button role="alert" onClick={retry}>保存できませんでした。保存を再試行</button>}
    {saving === 'saving' && <small>保存中…</small>}
  </section>
}
