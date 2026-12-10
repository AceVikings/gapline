import { useEffect, useRef } from 'react'

export function Cursor() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const el = ref.current!
    let tx = -100, ty = -100, x = -100, y = -100, s = 1, ts = 1
    let raf = 0
    const move = (e: MouseEvent) => { tx = e.clientX; ty = e.clientY }
    const over = (e: MouseEvent) => {
      const t = e.target as Element | null
      ts = t?.closest('a, button, summary, select, label, [data-hover]') ? 2.5 : 1
    }
    const loop = () => {
      x += (tx - x) * 0.18
      y += (ty - y) * 0.18
      s += (ts - s) * 0.12
      el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s})`
      raf = requestAnimationFrame(loop)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseover', over)
    raf = requestAnimationFrame(loop)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseover', over); cancelAnimationFrame(raf) }
  }, [])
  return <div ref={ref} className="gl-cursor" aria-hidden="true" style={{ transform: 'translate3d(-100px,-100px,0)' }} />
}
