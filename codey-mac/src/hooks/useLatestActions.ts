import { useRef } from 'react'

type Actions = { [name: string]: (...args: never[]) => unknown }

/**
 * The same object on every render, whose functions run the newest version of
 * the ones passed in. For handing callbacks to memoized rows: they always act
 * on current state, and never make a row draw again.
 */
export function useLatestActions<T extends { [K in keyof T]: (...args: never[]) => unknown }>(actions: T): T {
  const latest = useRef(actions)
  latest.current = actions
  const stable = useRef<T | null>(null)
  if (!stable.current) {
    const out: Actions = {}
    for (const name of Object.keys(actions)) out[name] = (...args) => (latest.current as Actions)[name](...args)
    stable.current = out as T
  }
  return stable.current
}
