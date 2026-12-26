import { ShoppingChat } from './components/ShoppingChat'
import { DndContext, DragOverlay, closestCorners } from '@dnd-kit/core'
import { SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable'
import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState, useEffect, useRef } from 'react'
import { BoardColumnSection } from './components/BoardColumnSection'
import { ShoppingBoard } from './components/ShoppingBoard'
import { SortableItemCard } from './components/SortableItemCard'
import { useListBoard } from './hooks/useListBoard'
import { useShoppingBoard } from './hooks/useShoppingBoard'
import './styles/board.css'
import type { BasketItems, CheckedItems, PageMode, BoardColumn } from './types/board'

const API_BASE = import.meta.env.DEV ? 'http://localhost:8787' : ''

type ImportedAppState = {
  lists: BoardColumn[]
  checkedItems: CheckedItems
  basketItems: BasketItems
  shoppingMemo: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readMarkedItems = (value: unknown): Record<string, true> | null => {
  if (!isRecord(value)) return null

  const markedItems: Record<string, true> = {}
  for (const [key, isMarked] of Object.entries(value)) {
    if (isMarked !== true) return null
    markedItems[key] = true
  }
  return markedItems
}

const parseImportedAppState = (value: unknown): ImportedAppState | null => {
  if (!isRecord(value) || !Array.isArray(value.lists)) return null

  const lists: BoardColumn[] = []
  const itemIds = new Set<string>()

  for (const list of value.lists) {
    if (!isRecord(list) || typeof list.id !== 'string' || typeof list.title !== 'string' || !Array.isArray(list.items)) {
      return null
    }

    const items: BoardColumn['items'] = []
    for (const item of list.items) {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || itemIds.has(item.id)) {
        return null
      }
      itemIds.add(item.id)
      items.push({ id: item.id, name: item.name })
    }
    lists.push({ id: list.id, title: list.title, items })
  }

  const checkedItems = readMarkedItems(value.checkedItems)
  const basketItems = readMarkedItems(value.basketItems)
  if (!checkedItems || !basketItems) return null

  return {
    lists,
    checkedItems,
    basketItems,
    shoppingMemo: typeof value.shoppingMemo === 'string' ? value.shoppingMemo : '',
  }
}

const listKey = (() => {
  const params = new URLSearchParams(window.location.search)
  let key = params.get('list')
  if (!key) {
    key = crypto.randomUUID()
    params.set('list', key)
    const newUrl = `${window.location.pathname}?${params.toString()}`
    window.history.replaceState({}, '', newUrl)
  }
  return key
})()

type ItemSearchFieldProps = {
  className: string
  value: string
  onChange: (value: string) => void
  onClear: () => void
}

function ItemSearchField({ className, value, onChange, onClear }: ItemSearchFieldProps) {
  return (
    <label className={`item-search ${className}`}>
      <input
        type="search"
        aria-label="品目を検索"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="品目を検索"
      />
      {value ? (
        <button
          type="button"
          className="item-search-clear-button"
          onClick={onClear}
          aria-label="検索をクリア"
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
      ) : null}
    </label>
  )
}

function App() {
  const [columns, setColumns] = useState<BoardColumn[]>([])
  const [pageMode, setPageMode] = useState<PageMode>('lists')
  const [checkedItems, setCheckedItems] = useState<CheckedItems>({})
  const [basketItems, setBasketItems] = useState<BasketItems>({})
  const [shoppingMemo, setShoppingMemo] = useState('')
  const [isMemoOpen, setIsMemoOpen] = useState(false)
  const [isLoaded, setIsLoaded] = useState(false)
  const [itemSearchQuery, setItemSearchQuery] = useState('')
  const [expandedMobileColumnId, setExpandedMobileColumnId] = useState<string | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const loadAppState = async () => {
      try {
        const response = await fetch(`${API_BASE}/api/app-state`, {
          headers: {
            'x-list-key': listKey,
          },
        })
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        const data: unknown = await response.json()
        const rawData = isRecord(data) ? data : {}
        const rawLists = Array.isArray(rawData.lists) ? rawData.lists : []
        const rawChecked = isRecord(rawData.checkedItems) ? rawData.checkedItems : {}
        const rawBasket = isRecord(rawData.basketItems) ? rawData.basketItems : {}
        const rawShoppingMemo = typeof rawData.shoppingMemo === 'string' ? rawData.shoppingMemo : ''

        const itemKeyToUuidMap = new Map<string, string>()

        const migratedLists: BoardColumn[] = rawLists.flatMap((column) => {
          if (!isRecord(column)) return []

          const columnId = typeof column.id === 'string' && column.id ? column.id : `list-${Date.now()}`
          const rawItems = Array.isArray(column.items) ? column.items : []
          const items = rawItems.flatMap((item): BoardColumn['items'] => {
            if (!item) return []
            if (typeof item === 'string') {
              const uuid = crypto.randomUUID()
              const oldKey = `${columnId}::${item}`
              itemKeyToUuidMap.set(oldKey, uuid)
              return [{ id: uuid, name: item }]
            }
            if (isRecord(item) && item.id && item.name) {
              return [{ id: String(item.id), name: String(item.name) }]
            }
            return [{ id: crypto.randomUUID(), name: String(item) }]
          })

          return [{
            id: columnId,
            title: typeof column.title === 'string' && column.title ? column.title : '無題のリスト',
            items,
          }]
        })

        const migratedCheckedItems: Record<string, true> = {}
        const migratedBasketItems: Record<string, true> = {}

        Object.keys(rawChecked).forEach((key) => {
          if (rawChecked[key]) {
            if (itemKeyToUuidMap.has(key)) {
              const newUuid = itemKeyToUuidMap.get(key)!
              migratedCheckedItems[newUuid] = true
            } else {
              migratedCheckedItems[key] = true
            }
          }
        })

        Object.keys(rawBasket).forEach((key) => {
          if (rawBasket[key]) {
            if (itemKeyToUuidMap.has(key)) {
              const newUuid = itemKeyToUuidMap.get(key)!
              migratedBasketItems[newUuid] = true
            } else {
              migratedBasketItems[key] = true
            }
          }
        })

        setColumns(migratedLists)
        setExpandedMobileColumnId(migratedLists[0]?.id ?? null)
        setCheckedItems(migratedCheckedItems)
        setBasketItems(migratedBasketItems)
        setShoppingMemo(rawShoppingMemo)
        setIsLoaded(true)
      } catch (error) {
        console.error('Failed to fetch app state:', error)
      }
    }

    loadAppState()
  }, [])


  const saveQueue = useRef(Promise.resolve())
  const [saving, setSaving] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!isLoaded) return
    let current = true
    const body = JSON.stringify({ lists: columns, checkedItems, basketItems, shoppingMemo })
    // Serialize full snapshots so an older write cannot overwrite a newer one.
    saveQueue.current = saveQueue.current.then(async () => {
      if (current) setSaving('saving')
      const response = await fetch(`${API_BASE}/api/app-state`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-list-key': listKey },
        body, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) throw Error(`Save failed: HTTP ${response.status}`)
      if (current) setSaving('')
    }).catch(error => {
      console.error('[app-state] save failed', error)
      if (current) setSaving('failed')
    })
    return () => { current = false }
  }, [columns, checkedItems, basketItems, shoppingMemo, isLoaded, retry])

  const listBoard = useListBoard({
    columns,
    setColumns,
    setCheckedItems,
    setBasketItems,
  })
  const shoppingBoard = useShoppingBoard({
    columns,
    checkedItems,
    basketItems,
    setCheckedItems,
    setBasketItems,
  })

  const normalizedItemSearchQuery = itemSearchQuery.trim().toLocaleLowerCase('ja-JP')
  const itemSearchResults = normalizedItemSearchQuery
    ? columns.flatMap((column) =>
      column.items
        .filter((item) => item.name.toLocaleLowerCase('ja-JP').includes(normalizedItemSearchQuery))
        .map((item) => ({ ...item, columnId: column.id })),
    )
    : []

  const activeItemName = (() => {
    if (!listBoard.activeItemId) return null
    for (const col of columns) {
      if (!col.items) continue
      const found = col.items.find((item) => item.id === listBoard.activeItemId)
      if (found) return found.name
    }
    return null
  })()

  const activeColumnTitle = (() => {
    if (!listBoard.activeItemId) return null
    const found = columns.find((col) => col.id === listBoard.activeItemId)
    return found ? found.title : null
  })()



  const handleExport = () => {
    const exportData = {
      lists: columns.map((col) => ({
        id: col.id,
        title: col.title,
        items: col.items || [],
      })),
      checkedItems,
      basketItems,
      shoppingMemo,
    }
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const now = new Date()
    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '')
    const timeStr = now.toTimeString().slice(0, 8).replace(/:/g, '')
    const timestamp = `${dateStr}-${timeStr}`
    const a = document.createElement('a')
    a.href = url
    a.download = `kaimono-memo-${listKey}-${timestamp}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    try {
      const importedData = parseImportedAppState(JSON.parse(await file.text()))
      if (!importedData) {
        window.alert('買い物メモのバックアップファイルとして読み込めませんでした。')
        return
      }

      const shouldReplace = window.confirm('現在のリストは、インポートするデータに置き換わります。続けますか？')
      if (!shouldReplace) return

      setColumns(importedData.lists)
      setCheckedItems(importedData.checkedItems)
      setBasketItems(importedData.basketItems)
      setShoppingMemo(importedData.shoppingMemo)
    } catch {
      window.alert('JSONファイルを読み込めませんでした。ファイルの内容を確認してください。')
    }
  }

  if (!isLoaded) {
    return (
      <div className="loading-screen">
        <div className="loading-spinner" />
        <p className="loading-text">データを読み込み中...</p>
      </div>
    )
  }

  return (
    <main className={pageMode === 'chat' ? 'board-page chat-page' : 'board-page'}>
      <div className="board-toolbar">
        <div className="board-toolbar-nav">
          <button
            type="button"
            className={`top-nav-button ${pageMode === 'lists' && listKey !== 'sample' ? 'is-active' : ''}`}
            onClick={() => setPageMode('lists')}
          >
            リスト一覧
          </button>
        <button
          type="button"
          className={`top-nav-button ${pageMode === 'shopping' && listKey !== 'sample' ? 'is-active' : ''}`}
          onClick={() => setPageMode('shopping')}
        >
          買い物リスト
        </button>
        <button type="button" className={`top-nav-button ${pageMode === 'chat' ? 'is-active' : ''}`}
          onClick={() => setPageMode('chat')}>チャット</button>
        <button
          type="button"
          className="top-nav-button memo-button"
          onClick={() => setIsMemoOpen(true)}
          aria-label="買い物メモを開く"
        >
          メモ
        </button>
        </div>
        {pageMode === 'lists' ? (
          <ItemSearchField
            className="item-search-desktop"
            value={itemSearchQuery}
            onChange={setItemSearchQuery}
            onClear={() => setItemSearchQuery('')}
          />
        ) : null}
        <button
          type="button"
          className="top-nav-button export-button"
          onClick={handleExport}
        >
          エクスポート
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          className="import-input"
          onChange={handleImport}
        />
        <button
          type="button"
          className="top-nav-button"
          onClick={() => importInputRef.current?.click()}
        >
          インポート
        </button>
        <button
          type="button"
          className={`top-nav-button ${listKey === 'sample' ? 'is-active' : ''}`}
          onClick={() => {
            window.location.href = '?list=sample'
          }}
        >
          サンプル
        </button>
      </div>

       {pageMode === 'lists' ? (
        <>
          <ItemSearchField
            className="item-search-mobile"
            value={itemSearchQuery}
            onChange={setItemSearchQuery}
            onClear={() => setItemSearchQuery('')}
          />
          {normalizedItemSearchQuery ? (
            <section className="item-search-results" aria-label="品目の検索結果">
              {itemSearchResults.length === 0 ? (
                <p className="item-search-empty">該当する品目はありません。</p>
              ) : (
                itemSearchResults.map((item) => (
                  <SortableItemCard
                    key={item.id}
                    columnId={item.columnId}
                    item={item}
                    checked={Boolean(checkedItems[item.id])}
                    isEditing={listBoard.editingCardKey === item.id}
                    editingValue={listBoard.editingCardValue}
                    onToggleChecked={shoppingBoard.toggleChecked}
                    onStartEditCard={listBoard.startEditCard}
                    onEditingCardValueChange={listBoard.setEditingCardValue}
                    onCommitEditCard={listBoard.commitEditCard}
                    onCancelEditCard={listBoard.cancelEditCard}
                    onDeleteCard={listBoard.deleteCard}
                    isDraggable={false}
                  />
                ))
              )}
            </section>
          ) : (
        <DndContext
          sensors={listBoard.sensors}
          collisionDetection={closestCorners}
          onDragStart={listBoard.handleDragStart}
          onDragOver={listBoard.handleDragOver}
          onDragEnd={listBoard.handleDragEnd}
          onDragCancel={listBoard.handleDragCancel}
        >
          <SortableContext
            items={columns.map((col) => col.id)}
            strategy={horizontalListSortingStrategy}
          >
            <section className="board" aria-label="買い物ボード">
              {columns.map((column) => (
                <BoardColumnSection
                  key={column.id}
                  column={column}
                  isOver={listBoard.overColumnId === column.id}
                  isEditingTitle={listBoard.editingColumnId === column.id}
                  editingTitleValue={listBoard.editingTitleValue}
                  isAddingCard={listBoard.addingCardColumnId === column.id}
                  newCardValue={listBoard.newCardValue}
                  checkedItems={checkedItems}
                  editingCardKey={listBoard.editingCardKey}
                  editingCardValue={listBoard.editingCardValue}
                  onStartTitleEdit={listBoard.startTitleEdit}
                  onEditingTitleChange={listBoard.setEditingTitleValue}
                  onCommitTitle={listBoard.commitTitleEdit}
                  onCancelTitleEdit={listBoard.cancelTitleEdit}
                  onDeleteColumn={listBoard.deleteColumn}
                  onMoveColumn={listBoard.moveColumn}
                  onStartAddCard={listBoard.startAddCard}
                  onNewCardValueChange={listBoard.setNewCardValue}
                  onAddCard={listBoard.addCard}
                  onCancelAddCard={listBoard.cancelAddCard}
                  onToggleChecked={shoppingBoard.toggleChecked}
                onStartEditCard={listBoard.startEditCard}
                onEditingCardValueChange={listBoard.setEditingCardValue}
                onCommitEditCard={listBoard.commitEditCard}
                onCancelEditCard={listBoard.cancelEditCard}
                onDeleteCard={listBoard.deleteCard}
                isMobileExpanded={expandedMobileColumnId === column.id}
                onToggleMobileExpanded={(columnId) => {
                  setExpandedMobileColumnId((current) => current === columnId ? null : columnId)
                }}
              />
            ))}
            <section className="add-list-column">
              {listBoard.isAddingList ? (
                <div className="add-list-form">
                  <input
                    className="add-list-input"
                    value={listBoard.newListTitle}
                    onChange={(event) => listBoard.setNewListTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        listBoard.addList()
                      }

                      if (event.key === 'Escape') {
                        listBoard.cancelAddList()
                      }
                    }}
                    placeholder="リスト名を入力"
                    autoFocus
                  />
                  <div className="add-list-actions">
                    <button
                      type="button"
                      className="confirm-add-list-button"
                      onClick={listBoard.addList}
                    >
                      追加
                    </button>
                    <button
                      type="button"
                      className="cancel-add-list-button"
                      onClick={listBoard.cancelAddList}
                    >
                      キャンセル
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="add-list-button add-list-column-button"
                  onClick={listBoard.startAddList}
                >
                  リスト追加
                </button>
              )}
            </section>
          </section>
        </SortableContext>

          <DragOverlay>
            {activeColumnTitle ? (
              <div className="board-column board-column-overlay" style={{ width: '18.5rem', opacity: 0.8 }}>
                <header className="column-header">
                  <div className="column-title-row">
                    <span className="column-title-button">{activeColumnTitle}</span>
                  </div>
                </header>
              </div>
            ) : listBoard.activeItemId ? (
              <article className="item-card item-card-overlay">
                <p className="item-name">{activeItemName}</p>
              </article>
            ) : null}
          </DragOverlay>
        </DndContext>
          )}
        </>
      ) : pageMode === 'shopping' ? (
        <ShoppingBoard
          shoppingItems={shoppingBoard.shoppingItems}
          basketItems={shoppingBoard.basketListItems}
          onMoveToBasket={shoppingBoard.moveToBasket}
          onMoveBackToShopping={shoppingBoard.moveBackToShopping}
          onCompleteShopping={shoppingBoard.completeShopping}
        />
      ) : null}
      <ShoppingChat visible={pageMode === 'chat'} endpoint={`${API_BASE}/api/chat`}
        board={{ lists: columns, checkedItems, basketItems }}
        saving={saving} retry={() => setRetry(value => value + 1)}
        apply={next => {
          setColumns(next.lists)
          setCheckedItems(next.checkedItems)
        }} />
      {isMemoOpen ? (
        <div className="memo-dialog-backdrop" role="presentation" onMouseDown={() => setIsMemoOpen(false)}>
          <section
            className="memo-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="memo-dialog-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="memo-dialog-header">
              <div>
                <h1 id="memo-dialog-title">買い物メモ</h1>
              </div>
              <button type="button" className="memo-close-button" onClick={() => setIsMemoOpen(false)} aria-label="メモを閉じる">
                <FontAwesomeIcon icon={faXmark} />
              </button>
            </div>
            <textarea
              className="memo-textarea"
              value={shoppingMemo}
              onChange={(event) => setShoppingMemo(event.target.value)}
              autoFocus
            />
            <div className="memo-dialog-actions">
              <button
                type="button"
                className="memo-clear-button"
                onClick={() => setShoppingMemo('')}
                disabled={!shoppingMemo}
              >
                クリア
              </button>
              <button type="button" className="memo-done-button" onClick={() => setIsMemoOpen(false)}>
                閉じる
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  )
}

export default App
