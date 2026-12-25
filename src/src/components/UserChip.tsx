import { openUserCardSafe } from '#/lib/dootask'

interface UserChipProps {
  userid: number
  name: string
  avatar?: string
  roleBadge?: string
  size?: 'sm' | 'md'
  className?: string
}

export function UserChip({
  userid,
  name,
  avatar,
  roleBadge,
  size = 'sm',
  className = '',
}: UserChipProps) {
  const initial = (name || '?').trim().slice(0, 1).toUpperCase()
  const avatarSize = size === 'md' ? 'h-7 w-7 text-xs' : 'h-5 w-5 text-[10px]'

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        void openUserCardSafe(userid)
      }}
      title={name}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full bg-fill px-2 py-0.5 text-left transition-colors oc-hover-fill ${className}`}
    >
      {avatar ? (
        <img
          src={avatar}
          alt={name}
          className={`${avatarSize} shrink-0 rounded-full object-cover`}
        />
      ) : (
        <span
          className={`${avatarSize} inline-flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-primary-text`}
        >
          {initial}
        </span>
      )}
      <span
        className={`truncate font-medium text-foreground ${size === 'md' ? 'text-sm' : 'text-xs'}`}
      >
        {name}
      </span>
      {roleBadge ? (
        <span className="shrink-0 rounded bg-block px-1 py-0.5 text-[10px] font-medium text-text-2">
          {roleBadge}
        </span>
      ) : null}
    </button>
  )
}
