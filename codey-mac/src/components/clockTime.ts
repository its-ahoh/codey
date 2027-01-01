// `toLocaleTimeString` looks its locale data up again on every call. With a
// timestamp on each of hundreds of messages that was most of a redraw.
const clock = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' })

export const fmtTime = (ts: number): string => clock.format(ts)
