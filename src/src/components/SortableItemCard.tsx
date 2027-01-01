import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { faCheck, faGripVertical, faPenToSquare } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { KeyboardEvent } from 'react'
import type { BoardItem } from '../types/board'

type SortableItemCardProps = {
  columnId: string
  item: BoardItem
  checked: boolean
  isEditing: boolean
  editingValue: string
  onToggleChecked: (itemId: string) => void
  onStartEditCard: (columnId: string, itemId: string, currentName: string) => void
  onEditingCardValueChange: (value: string) => void
  onCommitEditCard: (columnId: string, itemId: string) => void
  onCancelEditCard: () => void
  onDeleteCard: (columnId: string, itemId: string) => void
  isDraggable?: boolean
}

export function SortableItemCard({
  columnId,
  item,
  checked,
  isEditing,
  editingValue,
  onToggleChecked,
  onStartEditCard,
  onEditingCardValueChange,
  onCommitEditCard,
  onCancelEditCard,
  onDeleteCard,
  isDraggable = true,
}: SortableItemCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: item.id,
    data: {
      type: 'item',
      columnId,
      itemId: item.id,
    },
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <article
      ref={isDraggable ? setNodeRef : undefined}
      style={isDraggable ? style : undefined}
      className={`item-card ${isDragging ? 'is-dragging' : ''} ${
        checked ? 'is-checked' : ''
      }`}
    >
      {isDraggable ? (
        <button
          type="button"
          className="item-drag-handle"
          aria-label={`${item.name}を並べ替え`}
          onPointerDown={(event) => event.stopPropagation()}
          {...attributes}
          {...listeners}
        >
          <FontAwesomeIcon icon={faGripVertical} />
        </button>
      ) : null}
      <button
        type="button"
        className="item-edit-button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onStartEditCard(columnId, item.id, item.name)
        }}
        aria-label={`${item.name}を編集`}
        >
        <FontAwesomeIcon icon={faPenToSquare} />
      </button>
      {isEditing ? (
        <div className="item-edit-form">
          <input
            className="item-name-input"
            value={editingValue}
            onChange={(event) => onEditingCardValueChange(event.target.value)}
            onBlur={() => onCommitEditCard(columnId, item.id)}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === 'Enter') {
                onCommitEditCard(columnId, item.id)
              }

              if (event.key === 'Escape') {
                onCancelEditCard()
              }
            }}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
          />
          <div className="item-edit-actions">
            <button
              type="button"
              className="item-edit-delete-button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onDeleteCard(columnId, item.id)}
            >
              削除
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="item-card-body"
          onClick={() => onToggleChecked(item.id)}
          aria-pressed={checked}
        >
          <span className={`item-check-circle ${checked ? 'is-checked' : ''}`} aria-hidden="true">
            {checked ? <FontAwesomeIcon icon={faCheck} /> : null}
          </span>
          <p className="item-name">{item.name}</p>
        </button>
      )}
    </article>
  )
}
