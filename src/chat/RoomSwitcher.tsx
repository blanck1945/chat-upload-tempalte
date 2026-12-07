import type { ChatRoomOption } from './lib'

type Props = {
  rooms: ChatRoomOption[]
  activeRoomId: string
  onSelect: (roomId: string) => void
}

export function RoomSwitcher({ rooms, activeRoomId, onSelect }: Props) {
  if (rooms.length <= 1) return null

  return (
    <nav className="room-switcher" aria-label="Chats">
      {rooms.map((room) => (
        <button
          key={room.id}
          type="button"
          className={`room-chip${room.id === activeRoomId ? ' active' : ''}`}
          aria-current={room.id === activeRoomId ? 'true' : undefined}
          onClick={() => onSelect(room.id)}
        >
          {room.label}
        </button>
      ))}
    </nav>
  )
}
