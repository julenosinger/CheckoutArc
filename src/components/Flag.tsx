import { Globe } from 'lucide-react'

/** Small inline SVG flags (no emoji, no network). Other countries get a globe. */
const FLAGS: Record<string, React.ReactNode> = {
  BR: (
    <>
      <rect width="24" height="16" fill="#009c3b" />
      <path d="M12 2 22 8 12 14 2 8Z" fill="#ffdf00" />
      <circle cx="12" cy="8" r="3.3" fill="#002776" />
    </>
  ),
  MX: (
    <>
      <rect width="8" height="16" fill="#006847" />
      <rect x="8" width="8" height="16" fill="#fff" />
      <rect x="16" width="8" height="16" fill="#ce1126" />
      <circle cx="12" cy="8" r="1.7" fill="#8c6d3f" />
    </>
  ),
  AR: (
    <>
      <rect width="24" height="16" fill="#74acdf" />
      <rect y="5.3" width="24" height="5.4" fill="#fff" />
      <circle cx="12" cy="8" r="1.6" fill="#f6b40e" />
    </>
  ),
  CO: (
    <>
      <rect width="24" height="8" fill="#fcd116" />
      <rect y="8" width="24" height="4" fill="#003893" />
      <rect y="12" width="24" height="4" fill="#ce1126" />
    </>
  ),
  US: (
    <>
      <rect width="24" height="16" fill="#fff" />
      {[0, 2, 4, 6, 8, 10, 12].map((i) => (
        <rect key={i} y={(i * 16) / 13} width="24" height={16 / 13} fill="#b22234" />
      ))}
      <rect width="10.5" height="8.6" fill="#3c3b6e" />
    </>
  ),
}

export function Flag({ code, className = '' }: { code: string; className?: string }) {
  const art = FLAGS[code]
  if (!art) return <Globe size={18} className={`text-ink/50 ${className}`} aria-hidden />
  return (
    <svg viewBox="0 0 24 16" width="24" height="16" className={`rounded-[3px] ring-1 ring-ink/10 ${className}`} aria-hidden>
      {art}
    </svg>
  )
}
