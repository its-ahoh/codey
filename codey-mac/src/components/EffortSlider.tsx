import React, { useRef, useState } from 'react'
import { C } from '../theme'
import { EFFORT_LEVELS, effortAtRatio, effortRatio, effortStep, effortTone, type EffortLevel } from './effortSliderModel'

interface Props {
  /** The level in effect. */
  value: string
  /** The level used when nothing overrides it, marked on the track. */
  defaultLevel?: string
  onChange: (level: EffortLevel) => void
  ariaLabel?: string
  style?: React.CSSProperties
}

const THUMB = 14
const TRACK = 6

/**
 * Effort as a bar you drag. Five stops, low to max; the bar and its handle
 * grow stronger in colour the higher it is set, so the cost of a high setting
 * is visible without reading the label.
 */
export const EffortSlider: React.FC<Props> = ({ value, defaultLevel, onChange, ariaLabel = 'Effort', style }) => {
  const trackRef = useRef<HTMLDivElement>(null)
  // While dragging the bar follows the pointer; the choice is saved once, on release.
  const [dragLevel, setDragLevel] = useState<EffortLevel | null>(null)
  const shown = dragLevel ?? value
  const ratio = effortRatio(shown)
  const tone = effortTone(shown)
  const color = `color-mix(in srgb, ${C.accent} ${tone.strength}%, ${C.surface3})`

  const levelAt = (clientX: number): EffortLevel => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return effortAtRatio(effortRatio(value))
    return effortAtRatio((clientX - rect.left) / rect.width)
  }
  const commit = (level: EffortLevel) => { if (level !== value) onChange(level) }

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={EFFORT_LEVELS.length - 1}
      aria-valuenow={Math.round(ratio * (EFFORT_LEVELS.length - 1))}
      aria-valuetext={shown}
      title={`Effort: ${shown}. Drag to change.`}
      onKeyDown={event => {
        const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? effortStep(value, 1)
          : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? effortStep(value, -1)
          : event.key === 'Home' ? EFFORT_LEVELS[0]
          : event.key === 'End' ? EFFORT_LEVELS[EFFORT_LEVELS.length - 1]
          : null
        if (!next) return
        event.preventDefault()
        commit(next)
      }}
      onPointerDown={event => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragLevel(levelAt(event.clientX))
      }}
      onPointerMove={event => { if (dragLevel) setDragLevel(levelAt(event.clientX)) }}
      onPointerUp={event => {
        if (!dragLevel) return
        event.currentTarget.releasePointerCapture(event.pointerId)
        setDragLevel(null)
        commit(levelAt(event.clientX))
      }}
      onPointerCancel={() => setDragLevel(null)}
      style={{
        position: 'relative', height: 22, padding: `0 ${THUMB / 2}px`, boxSizing: 'border-box',
        cursor: dragLevel ? 'grabbing' : 'pointer', touchAction: 'none', outline: 'none', userSelect: 'none',
        ...style,
      }}
    >
      <div ref={trackRef} style={{ position: 'relative', height: '100%' }}>
        <div style={{
          position: 'absolute', left: -THUMB / 2, right: -THUMB / 2, top: '50%', height: TRACK,
          marginTop: -TRACK / 2, borderRadius: TRACK / 2, background: C.surface3,
        }} />
        <div style={{
          position: 'absolute', left: -THUMB / 2, top: '50%', height: TRACK, marginTop: -TRACK / 2,
          width: `calc(${ratio * 100}% + ${THUMB / 2}px)`, borderRadius: TRACK / 2,
          background: color,
          boxShadow: tone.glow ? `0 0 ${tone.glow}px ${color}` : undefined,
          transition: dragLevel ? 'none' : 'width 0.14s ease, background 0.14s ease',
        }} />
        {EFFORT_LEVELS.map((level, index) => {
          const at = index / (EFFORT_LEVELS.length - 1)
          const isDefault = level === defaultLevel
          const filled = at <= ratio
          return (
            <span
              key={level}
              aria-hidden
              style={{
                position: 'absolute', top: '50%', left: `${at * 100}%`,
                // The default stop is a taller tick, so "back to default" has a target.
                width: 2, height: isDefault ? 10 : 2, marginLeft: -1, marginTop: isDefault ? -5 : -1,
                borderRadius: 1,
                background: isDefault ? C.fg2 : filled ? C.onAccent : C.fg3,
                opacity: isDefault ? 0.9 : 0.55,
              }}
            />
          )
        })}
        <div style={{
          position: 'absolute', top: '50%', left: `${ratio * 100}%`,
          width: THUMB, height: THUMB, marginLeft: -THUMB / 2, marginTop: -THUMB / 2,
          borderRadius: THUMB / 2, boxSizing: 'border-box',
          background: color, border: `2px solid ${C.surface}`,
          boxShadow: tone.glow ? `0 0 ${tone.glow + 2}px ${color}, 0 0 0 1px ${C.border2}` : `0 0 0 1px ${C.border2}`,
          transform: dragLevel ? 'scale(1.15)' : 'scale(1)',
          transition: dragLevel ? 'transform 0.1s ease' : 'left 0.14s ease, background 0.14s ease, transform 0.1s ease',
        }} />
      </div>
    </div>
  )
}

/** The level's name, in the same strength of colour as the bar. */
export const EffortLevelLabel: React.FC<{ level: string; suffix?: string; style?: React.CSSProperties }> = ({ level, suffix, style }) => {
  const tone = effortTone(level)
  return (
    <span style={{ fontSize: 12, fontWeight: 600, color: `color-mix(in srgb, ${C.accent} ${tone.strength}%, ${C.fg2})`, ...style }}>
      {level}{suffix ? <span style={{ color: C.fg3, fontWeight: 400 }}>{` ${suffix}`}</span> : null}
    </span>
  )
}
