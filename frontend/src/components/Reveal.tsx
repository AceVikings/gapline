import { useEffect, useRef, useState, type ElementType, type ReactNode } from 'react'

/** Per-character slide-up reveal. Words stay unbroken. */
export function SplitChars({ text, delay = 0, step = 28, className = '' }: { text: string; delay?: number; step?: number; className?: string }) {
  let i = 0
  return (
    <span className={className} aria-label={text}>
      {text.split(' ').map((w, wi, arr) => (
        <span key={wi} aria-hidden="true" style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
          {[...w].map((c) => {
            const d = delay + step * i++
            return (
              <span key={i} className="reveal-mask">
                <span className="reveal-in" style={{ animationDelay: `${d}ms` }}>{c}</span>
              </span>
            )
          })}
          {wi < arr.length - 1 ? ' ' : ''}
        </span>
      ))}
    </span>
  )
}

/** Slide-up reveal of a block when it enters the viewport. */
export function Reveal({ children, as: Tag = 'div', className = '', delay = 0 }: { children: ReactNode; as?: ElementType; className?: string; delay?: number }) {
  const ref = useRef<HTMLElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect() } }, { threshold: 0.1 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <Tag ref={ref} className={`${className} reveal-mask block`}>
      <span className={seen ? 'reveal-in block' : 'block'} style={seen ? { animationDelay: `${delay}ms` } : { transform: 'translateY(100%)' }}>
        {children}
      </span>
    </Tag>
  )
}
