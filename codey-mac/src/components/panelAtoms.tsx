import React from 'react'
import { C } from '../theme'

/**
 * The one look every page of the right panel shares: one surface, sections
 * split by a hairline instead of boxed in cards, a small grey heading, 13px
 * text. Color is kept for what needs the user, and for +/− counts.
 */
export const panel: Record<string, React.CSSProperties> = {
  page: { flex: 1, minHeight: 0, overflowY: 'auto', background: C.surface, color: C.fg, fontSize: 13, lineHeight: 1.45 },
  column: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: C.surface },
  section: { padding: '12px 14px', borderBottom: `1px solid ${C.border}` },
  sectionAttention: { background: `color-mix(in srgb, ${C.yellow} 12%, transparent)` },
  heading: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, color: C.fg3, fontSize: 12, marginBottom: 6 },
  row: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 0', minWidth: 0 },
  rowText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta: { color: C.fg3, fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 },
  link: { border: 'none', background: 'transparent', padding: 0, color: C.accent, fontSize: 12, cursor: 'pointer', textAlign: 'left' },
  empty: { color: C.fg3, fontSize: 13, lineHeight: 1.5, padding: '12px 14px' },
  // Page header of a side chat: back, title, actions.
  header: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px 9px 8px', flexShrink: 0, borderBottom: `1px solid ${C.border}` },
  title: { color: C.fg, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  subtitle: { color: C.fg3, fontSize: 12, marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  iconButton: {
    display: 'grid', placeItems: 'center', width: 26, height: 26, padding: 0, flexShrink: 0,
    border: 'none', borderRadius: 6, background: 'transparent', color: C.fg2, cursor: 'pointer',
  },
}

export const PanelSection: React.FC<{
  title: string
  /** Right end of the heading: a count, a time, a small action. */
  meta?: React.ReactNode
  /** The one tinted section: something is waiting for the user. */
  attention?: boolean
  children: React.ReactNode
}> = ({ title, meta, attention, children }) => (
  <section style={{ ...panel.section, ...(attention ? panel.sectionAttention : null) }}>
    <div style={{ ...panel.heading, ...(attention ? { color: C.yellow } : null) }}>
      <span>{title}</span>
      {meta != null && <span style={{ color: C.fg3 }}>{meta}</span>}
    </div>
    {children}
  </section>
)

export const PanelEmpty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div style={panel.empty}>{children}</div>
)
