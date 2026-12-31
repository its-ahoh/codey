import React, { useState, useEffect, useCallback } from 'react'
import { notifyConfigChanged } from './configChanged'
import { apiService } from '../services/api'
import { C } from '../theme'
import { fieldStyle, inputStyle, pageStyle, selectStyle, pillButton, Section, Toggle, unwrap } from './settingsAtoms'
import { UIIcon } from './UIIcons'
import { ProviderButton, ProviderLogo, ProviderPickerModal } from './ProviderPicker'
import type { CatalogModel, CatalogProvider } from '../codey-api'
import { ApiKeyEditor, type ApiKeyEntry } from './ApiKeyEditor'
import { AGENT_API_TYPE, AGENT_NAMES, ApiType, CLI_DEFAULT_MODEL, agentsPinnedTo, missingAllEndpoints, modelFitsApiType } from './modelApiType'
import { mainChatOf, switchMainAgent, withMainChat } from './mainChatSetting'

interface SettingsTabProps {
  isGatewayRunning: boolean
}

interface ModelEntry {
  apiType: ApiType
  model: string
  apiKeyRef?: string
  provider?: string
}
interface AgentSlot { enabled?: boolean }
interface FallbackEntry { agent: string; model?: string }
interface FallbackCfg { enabled: boolean; order: FallbackEntry[] }
// Each agent expects a specific apiType — surfacing this in the UI keeps users
// from picking a model the agent's CLI cannot actually authenticate against.
// Re-exported for the settings sub-tabs that already import from here.
export { AGENT_API_TYPE, AGENT_NAMES }

// Where the user goes to install each agent's CLI when it isn't on PATH.
// Picked to land on the official quickstart / install page rather than a
// generic homepage so the next click is "run this command".
export const AGENT_INSTALL_URL: Record<string, string> = {
  'claude-code': 'https://docs.claude.com/en/docs/claude-code/quickstart',
  'opencode':    'https://opencode.ai',
  'codex':       'https://github.com/openai/codex',
  'pi':          'https://pi.dev',
  'cursor':      'https://cursor.com/docs/cli/installation',
  'grok':        'https://x.ai/cli',
}

// The install chip and the env editor moved to agentSettingsUi.tsx, next to
// the only page that renders them, so Settings ▸ Agents has one style
// vocabulary rather than pieces inherited from here.

// ── Model row (view + edit) ─────────────────────────────────────────

// What an 'all' model's bound key actually covers. An 'all' model claims both
// protocols, but each one is only wired up when the key defines its base URL —
// the other half stays on the ambient environment, which surfaces at run time
// as an authentication failure rather than a configuration one. This is the
// only place that gap is visible before a run, so it's stated plainly.
const AllEndpointsHint: React.FC<{ keyEntry?: ApiKeyEntry }> = ({ keyEntry }) => {
  const missing = missingAllEndpoints('all', keyEntry)
  const generic = 'Usable by every agent. Each protocol is wired up only if the selected API key defines its base URL — set both on the key to cover all agents.'
  if (!keyEntry || missing.length === 0) {
    return <div style={{ color: C.fg3, fontSize: 12, lineHeight: 1.45 }}>{generic}</div>
  }
  const stranded = missing.flatMap(agentsPinnedTo)
  return (
    <div style={{ color: C.warningFg, fontSize: 12, lineHeight: 1.45 }}>
      Key "{keyEntry.name}" defines no {missing.join(' or ')} base URL
      {missing.length === 2
        ? ' at all, so nothing is wired up and every agent falls back to the ambient environment.'
        : `, so that protocol falls back to the ambient environment${stranded.length ? ` and ${stranded.join(', ')} cannot use this model` : ''}.`}
      {' '}Add it under API Keys, or give this model a single-protocol API Type.
    </div>
  )
}

const ModelRow: React.FC<{
  entry: ModelEntry
  apis: ApiKeyEntry[]
  providers: CatalogProvider[]
  isNew?: boolean
  onSave: (draft: ModelEntry, previousId: string) => Promise<void>
  onDelete?: (modelId: string) => Promise<void>
  onCancel?: () => void
  onCreateKey: (key: ApiKeyEntry) => Promise<void>
}> = ({ entry, apis, providers, isNew, onSave, onDelete, onCancel, onCreateKey }) => {
  const [editing, setEditing] = useState(!!isNew)
  const [draft, setDraft] = useState<ModelEntry>(entry)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Inline "+ Add key": lets the user create the key this model needs without
  // switching to the API keys page, which would unmount this form and lose
  // the draft.
  const [addingKey, setAddingKey] = useState(false)

  const createKey = async (key: ApiKeyEntry) => {
    const name = key.name.trim()
    // apiKeys.save upserts, so an existing name would silently replace that key.
    if (apis.some(a => a.name === name)) throw new Error(`A key named "${name}" already exists.`)
    await onCreateKey({ ...key, name })
    // Functional update: the draft may have changed while the save was in flight.
    // A new model takes the protocol the new key serves, as picking it would.
    const a = !!key.anthropicBaseUrl, o = !!key.openaiBaseUrl
    setDraft(d => ({
      ...d, apiKeyRef: name, provider: d.provider ?? key.provider,
      ...(isNew && (a || o) && d.apiType !== 'cursor' && d.apiType !== 'grok'
        ? { apiType: (a && o ? 'all' : a ? 'anthropic' : 'openai') as ApiType } : {}),
    }))
    setAddingKey(false)
  }

  // Only sync from props when we're not actively editing — otherwise a parent
  // re-render (e.g. status poll) that re-creates the `entry` object literal
  // would wipe in-flight keystrokes. Key on `entry.model` so identity churn
  // alone doesn't trigger a reset.
  useEffect(() => { if (!editing) setDraft(entry) }, [entry.model, editing])

  // The picked company's models from models.dev — loads as soon as a company
  // is chosen, no key needed.
  const [catalog, setCatalog] = useState<CatalogModel[]>([])
  useEffect(() => {
    if (!editing || !draft.provider) { setCatalog([]); return }
    let live = true
    window.codey.providers.catalogModels(draft.provider)
      .then(r => { if (live) setCatalog(r.ok ? r.data : []) })
      .catch(() => { if (live) setCatalog([]) })
    return () => { live = false }
  }, [editing, draft.provider])

  const [picking, setPicking] = useState(false)
  const pickProvider = (id: string | undefined, model?: string) => {
    const next: ModelEntry = { ...draft, provider: id, ...(model ? { model } : {}) }
    // With no key bound, a new model takes the protocol the company speaks.
    const p = providers.find(pp => pp.id === id)
    if (isNew && !draft.apiKeyRef && p && draft.apiType !== 'cursor' && draft.apiType !== 'grok') {
      const a = !!p.anthropicBaseUrl, o = !!p.openaiBaseUrl
      if (a || o) next.apiType = a && o ? 'all' : a ? 'anthropic' : 'openai'
    }
    setDraft(next)
    setRemote({ busy: false, models: [] })
  }

  // Model ids the selected key can use, for the Model ID suggestions.
  const [remote, setRemote] = useState<{ busy: boolean; models: string[]; note?: string; err?: string }>({ busy: false, models: [] })
  const loadModels = async () => {
    if (!draft.apiKeyRef) return
    setRemote({ busy: true, models: [] })
    try {
      const r = unwrap(await window.codey.providers.models(draft.apiKeyRef))
      setRemote({ busy: false, models: r.models, note: `${r.models.length} models from ${r.source === 'provider' ? 'the provider' : 'models.dev'}` })
    } catch (e: any) {
      setRemote({ busy: false, models: [], err: `Couldn't list models: ${e?.message ?? String(e)}. Type the id instead.` })
    }
  }
  const pickKey = (ref: string | undefined) => {
    const next: ModelEntry = { ...draft, apiKeyRef: ref }
    // A new model on a key inherits the protocol that key can actually serve.
    const k = apis.find(a => a.name === ref)
    // ...and the key's company, unless one is already picked.
    if (k?.provider && !draft.provider) next.provider = k.provider
    if (isNew && k && draft.apiType !== 'cursor' && draft.apiType !== 'grok') {
      const a = !!k.anthropicBaseUrl, o = !!k.openaiBaseUrl
      if (a || o) next.apiType = a && o ? 'all' : a ? 'anthropic' : 'openai'
    }
    setDraft(next)
    setRemote({ busy: false, models: [] })
  }
  // "+ Add key" starts from the company already picked for this model.
  const keyPreset = providers.find(p => p.id === draft.provider)
  const newKeyEntry: ApiKeyEntry = keyPreset
    ? {
        name: apis.some(a => a.name === keyPreset.id) ? '' : keyPreset.id,
        apiKey: keyPreset.defaultApiKey ?? '', purpose: 'general', provider: keyPreset.id,
        anthropicBaseUrl: keyPreset.anthropicBaseUrl, openaiBaseUrl: keyPreset.openaiBaseUrl,
      }
    : { name: '', apiKey: '', purpose: 'general' }
  const listId = `model-ids-${entry.model || 'new'}`
  // The key's live list wins (it is what this key can really use); otherwise
  // the company's public list.
  const suggestions: CatalogModel[] = remote.models.length ? remote.models.map(id => ({ id })) : catalog
  const providerLabel = providers.find(p => p.id === draft.provider)?.label ?? draft.provider

  const save = async () => {
    if (!draft.model.trim()) return
    setBusy(true)
    setErr(null)
    try { await onSave(draft, entry.model); setEditing(false) }
    catch (e: any) { setErr(e?.message ?? String(e)) }
    finally { setBusy(false) }
  }

  if (!editing) {
    return (
      <div style={{
        padding: '12px 14px', borderRadius: 10, border: `1px solid ${C.border}`,
        background: C.surface2, marginBottom: 8,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
      }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 7 }}>
            {entry.provider && <ProviderLogo provider={providers.find(p => p.id === entry.provider)} label={entry.provider} size={18} />}
            {entry.model} <span style={{ color: C.fg3, fontWeight: 400, fontSize: 12, marginLeft: 6 }}>[{entry.apiType}]</span>
          </div>
          {entry.apiKeyRef && (
            <div style={{
              color: C.fg3,
              fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><UIIcon name="key" size={13} />{entry.apiKeyRef}</span>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          <button onClick={() => setEditing(true)} style={pillButton('ghost')}>Edit</button>
          {onDelete && <button onClick={() => onDelete(entry.model)} style={pillButton('danger')}>Delete</button>}
        </div>
      </div>
    )
  }

  return (
    <div style={{
      padding: 12, borderRadius: 10, border: `1px solid ${C.border2}`,
      background: C.surface2, marginBottom: 8,
    }}>
      <div style={{ display: 'grid', gridTemplateColumns: '100px 1fr', gap: 8, alignItems: 'center' }}>
        <label style={{ color: C.fg3, fontSize: 12 }}>Provider</label>
        <ProviderButton providers={providers} value={draft.provider} placeholder="Choose a provider and model"
          onOpen={() => setPicking(true)} onClear={() => pickProvider(undefined)} ariaLabel="Model provider" />
        <label style={{ color: C.fg3, fontSize: 12 }}>API Key</label>
        <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
          <select
            aria-label="Model API key"
            value={draft.apiKeyRef ?? ''}
            onChange={e => pickKey(e.target.value || undefined)}
            style={{ ...selectStyle, flex: 1, minWidth: 0 }}
          >
            <option value="">(use default — env vars)</option>
            {[...apis].filter(a => a.purpose !== 'voice').sort((a, b) => a.name.localeCompare(b.name)).map(a => (
              <option key={a.name} value={a.name}>{a.name}</option>
            ))}
          </select>
          <button onClick={() => setAddingKey(true)} style={{ ...pillButton('ghost'), flexShrink: 0 }} disabled={addingKey || busy}>+ Add key</button>
        </div>
        {addingKey && <>
          <span />
          <ApiKeyEditor
            entry={newKeyEntry}
            providers={providers}
            onSave={createKey}
            onCancel={() => setAddingKey(false)}
            saveLabel="Save key"
            cancelAriaLabel="Cancel new key"
          />
        </>}
        <label style={{ color: C.fg3, fontSize: 12 }}>Model ID</label>
        <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
          <input aria-label="Model ID" value={draft.model} onChange={e => setDraft({ ...draft, model: e.target.value })}
            list={suggestions.length ? listId : undefined}
            placeholder={suggestions.length ? 'Pick or type a model id' : 'e.g. claude-sonnet-4-5'} style={{ ...inputStyle, flex: 1, minWidth: 0 }}/>
          <button onClick={() => void loadModels()} disabled={!draft.apiKeyRef || remote.busy} style={pillButton('ghost')}
            title={draft.apiKeyRef ? 'Ask the selected key which models it can use' : 'Pick an API key first'}>
            {remote.busy ? 'Loading…' : 'Load models'}
          </button>
          {suggestions.length > 0 && (
            <datalist id={listId}>{suggestions.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
          )}
        </div>
        {(remote.note || remote.err || catalog.length > 0) && <>
          <span />
          <div style={{ color: remote.err ? C.warningFg : C.fg3, fontSize: 12 }}>
            {remote.err ?? remote.note ?? `${catalog.length} ${providerLabel} models listed by models.dev. Your key or proxy may accept only some of them.`}
          </div>
        </>}
        <label style={{ color: C.fg3, fontSize: 12 }}>API Type</label>
        <select aria-label="Model API type" value={draft.apiType} onChange={e => {
          setDraft({ ...draft, apiType: e.target.value as ApiType })
        }}
          style={{ ...selectStyle, width: '100%' }}>
          <option value="anthropic">anthropic (ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN)</option>
          <option value="openai">openai (OPENAI_BASE_URL + OPENAI_API_KEY)</option>
          <option value="all">all (third-party providers &amp; proxies)</option>
          <option value="cursor">cursor (Cursor CLI only, CURSOR_API_KEY)</option>
          <option value="grok">grok (Grok Build only, XAI_API_KEY)</option>
        </select>
        {draft.apiType === 'all' && <>
          <span />
          <AllEndpointsHint keyEntry={apis.find(a => a.name === draft.apiKeyRef)} />
        </>}
      </div>
      {picking && (
        <ProviderPickerModal providers={providers} mode="model" initialProvider={draft.provider}
          onClose={() => setPicking(false)}
          onPickProvider={id => pickProvider(id)}
          onPickModel={(providerId, modelId) => pickProvider(providerId, modelId)} />
      )}
      {err && <div style={{ color: C.red, fontSize: 12, marginTop: 8 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 10, justifyContent: 'flex-end' }}>
        <button onClick={() => { setEditing(false); setDraft(entry); setErr(null); setAddingKey(false); onCancel?.() }} style={pillButton('ghost')} disabled={busy}>Cancel</button>
        <button onClick={save} style={pillButton('primary')} disabled={busy || addingKey || !draft.model.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}

// ── Fallback chain editor (agent + optional model per step) ─────────

const FallbackList: React.FC<{
  order: FallbackEntry[]
  models: ModelEntry[]
  enabledAgents: string[]
  onChange: (next: FallbackEntry[]) => void
}> = ({ order, models, enabledAgents, onChange }) => {
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dropIdx, setDropIdx] = useState<number | null>(null)

  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= order.length || to > order.length) return
    const next = order.slice()
    const [moved] = next.splice(from, 1)
    next.splice(to > from ? to - 1 : to, 0, moved)
    onChange(next)
  }
  const remove = (i: number) => onChange(order.filter((_, idx) => idx !== i))
  const update = (i: number, patch: Partial<FallbackEntry>) => {
    const next = order.slice()
    next[i] = { ...next[i], ...patch }
    // Switching agents may invalidate the pinned model — clear it when the
    // apiType no longer matches so we don't ship an unusable combo.
    if (patch.agent && next[i].model) {
      const m = models.find(mm => mm.model === next[i].model)
      if (m && !modelFitsApiType(m.apiType, AGENT_API_TYPE[next[i].agent])) {
        next[i] = { agent: next[i].agent }
      }
    }
    onChange(next)
  }
  const add = () => {
    const agent = enabledAgents[0] ?? 'claude-code'
    onChange([...order, { agent }])
  }

  const modelsForAgent = (agent: string) => {
    const want = AGENT_API_TYPE[agent]
    return [...models]
      .filter(m => modelFitsApiType(m.apiType, want))
      .sort((a, b) => a.model.localeCompare(b.model))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {order.length === 0 && (
        <div style={{ color: C.fg3, fontSize: 12, padding: '6px 0' }}>
          No fallback steps. Add one to build a chain.
        </div>
      )}
      {order.map((entry, i) => {
        const isDragging = dragIdx === i
        const showInsertAbove = dropIdx === i && dragIdx !== null && dragIdx !== i && dragIdx !== i - 1
        return (
          <React.Fragment key={i}>
            {showInsertAbove && <div style={{ height: 2, background: C.accent, borderRadius: 1 }}/>}
            <div
              draggable
              onDragStart={e => {
                setDragIdx(i)
                e.dataTransfer.effectAllowed = 'move'
                // Firefox needs setData to start a drag; value is unused.
                e.dataTransfer.setData('text/plain', String(i))
              }}
              onDragOver={e => {
                if (dragIdx === null) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect()
                const before = e.clientY < rect.top + rect.height / 2
                setDropIdx(before ? i : i + 1)
              }}
              onDragEnd={() => { setDragIdx(null); setDropIdx(null) }}
              onDrop={e => {
                e.preventDefault()
                if (dragIdx !== null && dropIdx !== null) reorder(dragIdx, dropIdx)
                setDragIdx(null); setDropIdx(null)
              }}
              style={{
                display: 'flex', alignItems: 'center', gap: 8,
                background: C.surface2, border: `1px solid ${isDragging ? C.accent : C.border}`, borderRadius: 8,
                padding: '8px 12px',
                opacity: isDragging ? 0.4 : 1,
                cursor: 'grab',
              }}
            >
              <span style={{ color: C.fg3, fontSize: 14, cursor: 'grab', userSelect: 'none' }} title="Drag to reorder">⋮⋮</span>
              <span style={{
                color: i === 0 ? C.accent : C.fg3,
                fontSize: 12, fontWeight: i === 0 ? 600 : 400,
                width: 56, letterSpacing: 0.3,
              }}>{i === 0 ? 'DEFAULT' : `Step ${i + 1}`}</span>
              <select
                value={entry.agent}
                onChange={e => update(i, { agent: e.target.value })}
                style={{ ...selectStyle, width: 130 }}
              >
                {AGENT_NAMES.map(a => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              {(() => {
                // An empty row runs the model the first row for the same agent
                // pins, so only label it plain "default" when there is none.
                const first = order.find(o => o.agent === entry.agent && !!o.model)?.model
                const pinned = first === CLI_DEFAULT_MODEL ? undefined : first
                return (
              <select
                value={!pinned && entry.model === CLI_DEFAULT_MODEL ? '' : entry.model ?? ''}
                onChange={e => update(i, { model: e.target.value || undefined })}
                style={{ ...selectStyle, flex: 1, minWidth: 0 }}
              >
                {pinned
                  ? <>
                      <option value="">{`(same as ${pinned})`}</option>
                      <option value={CLI_DEFAULT_MODEL}>{CLI_DEFAULT_MODEL}</option>
                    </>
                  : <option value="">{CLI_DEFAULT_MODEL}</option>}
                {modelsForAgent(entry.agent).map(m => (
                  <option key={m.model} value={m.model}>{m.model} [{m.apiType}]</option>
                ))}
              </select>
                )
              })()}
              {i === 0 ? (
                <span style={{
                  width: 28, height: 28, flexShrink: 0,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 11, color: C.fg3,
                }} title="The default agent — drag a row above to replace it">—</span>
              ) : (
                <button onClick={() => remove(i)} style={{
                  ...pillButton('danger'),
                  width: 28, height: 28, padding: 0, flexShrink: 0,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }} aria-label="Remove fallback"><UIIcon name="trash" size={13} /></button>
              )}
            </div>
            {dropIdx === order.length && i === order.length - 1 && dragIdx !== null && dragIdx !== i && (
              <div style={{ height: 2, background: C.accent, borderRadius: 1 }}/>
            )}
          </React.Fragment>
        )
      })}
      <div>
        <button onClick={add} style={pillButton('ghost')}>+ Add step</button>
      </div>
    </div>
  )
}

// ── Main Settings tab ────────────────────────────────────────────────

// Re-exported so existing importers keep working; the type (and the store
// behind it) lives in installedAgents.ts.
export type { InstallStatus } from './installedAgents'

export const SettingsTab: React.FC<SettingsTabProps> = ({ isGatewayRunning }) => {
  const [models, setModels] = useState<ModelEntry[]>([])
  const [fallback, setFallback] = useState<FallbackCfg>({ enabled: true, order: [] })
  const [advisor, setAdvisor] = useState<{ agent: string; model: string }>({ agent: '', model: '' })
  const [aide, setAide] = useState<{ agent: string; model: string }>({ agent: '', model: '' })
  const [threads, setThreads] = useState<{ agent: string; model: string }>({ agent: '', model: '' })
  const [apis, setApis] = useState<ApiKeyEntry[]>([])
  const [providers, setProviders] = useState<CatalogProvider[]>([])
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setError(null)
    try {
      const [m, f, d, ai, a, th] = await Promise.all([
        unwrap(await window.codey.models.list()),
        unwrap(await window.codey.fallback.get()),
        unwrap(await window.codey.dispatcher.get()),
        unwrap(await window.codey.aide.get()),
        unwrap(await window.codey.apiKeys.list()),
        unwrap(await window.codey.threadSettings.get()),
      ])
      setThreads({ agent: th.agent ?? '', model: th.model ?? '' })
      setModels(m); setFallback(f as FallbackCfg)
      setAdvisor({ agent: d.agent ?? '', model: d.model ?? '' })
      setAide({ agent: ai.agent ?? '', model: ai.model ?? '' })
      setApis(a as ApiKeyEntry[])
    } catch (e: any) { setError(e?.message ?? String(e)) }
    // The company list only feeds the picker; failing leaves "Any".
    try { setProviders(unwrap(await window.codey.providers.list())) } catch { /* keep Any only */ }
  }, [])

  useEffect(() => { if (isGatewayRunning) reload() }, [isGatewayRunning, reload])

  if (!isGatewayRunning) {
    return (
      <div style={pageStyle}>
        <div style={{ marginTop: 40, textAlign: 'center', color: C.fg3, fontSize: 13 }}>Gateway not available</div>
      </div>
    )
  }

  const saveModel = async (entry: ModelEntry, previousId: string) => {
    // Rename first so agent references update atomically, then upsert
    // the rest of the entry's fields.
    if (previousId && previousId !== entry.model) {
      await unwrap(await window.codey.models.rename(previousId, entry.model))
    }
    await unwrap(await window.codey.models.save(entry))
    notifyConfigChanged()
    await reload()
    setCreating(false)
  }
  // Keys only — the model draft stays in its card and is saved separately.
  // Reload so the new key shows up in every model's key list.
  const createKey = async (key: ApiKeyEntry) => {
    await unwrap(await window.codey.apiKeys.save(key))
    await reload()
  }
  const deleteModel = async (modelId: string) => {
    if (!confirm(`Delete model "${modelId}"?`)) return
    await unwrap(await window.codey.models.delete(modelId))
    notifyConfigChanged()
    await reload()
  }

  const updateFallback = async (fb: FallbackCfg) => {
    setFallback(fb)
    await unwrap(await window.codey.fallback.set(fb))
    notifyConfigChanged()
  }

  const updateAdvisor = async (next: { agent: string; model: string }) => {
    setAdvisor(next)
    await unwrap(await window.codey.dispatcher.set({
      agent: next.agent || undefined,
      model: next.model || undefined,
    }))
  }

  const updateAide = async (next: { agent: string; model: string }) => {
    setAide(next)
    await unwrap(await window.codey.aide.set({
      agent: next.agent || undefined,
      model: next.model || undefined,
    }))
  }

  const updateThreads = async (next: { agent: string; model: string }) => {
    setThreads(next)
    await unwrap(await window.codey.threadSettings.set({
      agent: next.agent || undefined,
      model: next.model || undefined,
    }))
    notifyConfigChanged()
  }

  const modelsFor = (agent: string | undefined) => {
    const want = agent ? AGENT_API_TYPE[agent] : undefined
    return [...models]
      .filter(m => modelFitsApiType(m.apiType, want))
      .sort((a, b) => a.model.localeCompare(b.model))
  }
  // The main chat is row 1 of the fallback list, shown here under its own
  // name so nobody has to know that to change it.
  const mainChat = mainChatOf(fallback.order)
  const updateMainModel = (agent: string, model?: string) => {
    void updateFallback({ ...fallback, order: withMainChat(fallback.order, { agent, model }) })
  }
  const updateMainAgent = (agent: string) => {
    // A model belongs to an agent: only carry over one the new agent can run.
    const runs = (model?: string) => !!model && modelsFor(agent).some(m => m.model === model)
    void updateFallback({ ...fallback, order: switchMainAgent(fallback.order, agent, runs(mainChat?.model) ? mainChat?.model : undefined) })
    // Threads that follow the main agent cannot keep a model it cannot run.
    if (!threads.agent && threads.model && !runs(threads.model)) void updateThreads({ agent: '', model: '' })
  }
  // With no agent of their own, threads run on the main chat's agent.
  const threadAgent = threads.agent || mainChat?.agent
  const threadFollowsMain = !threads.agent || threads.agent === mainChat?.agent
  // The model that agent runs on when none is picked: the first one its
  // fallback steps name.
  const threadDefault = threadAgent && mainChatOf([{ agent: threadAgent }, ...fallback.order])?.model
  const pickerRow: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 8,
    background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 8,
    padding: '8px 12px',
  }

  // Mirror the fallback editor's filter: when an agent is picked, only show
  // models compatible with its apiType. When no agent is picked, show all.
  const advisorModels = (() => {
    const want = advisor.agent ? AGENT_API_TYPE[advisor.agent] : undefined
    return [...models]
      .filter(m => modelFitsApiType(m.apiType, want))
      .sort((a, b) => a.model.localeCompare(b.model))
  })()

  const aideModels = (() => {
    const want = aide.agent ? AGENT_API_TYPE[aide.agent] : undefined
    return [...models]
      .filter(m => modelFitsApiType(m.apiType, want))
      .sort((a, b) => a.model.localeCompare(b.model))
  })()

  // Agents already in the fallback chain — used to seed "+ Add step" with a
  // sensible default. It does not gate what the chat agent picker offers.
  const enabledAgents = AGENT_NAMES.filter(a =>
    fallback.order.some(e => e.agent === a)
  )

  return (
    <div style={pageStyle}>
      {error && <div style={{ background: C.red + '22', color: C.red, padding: 10, borderRadius: 8, marginBottom: 10, fontSize: 12 }}>{error}</div>}

      <Section first title="Main chat" description="Runs your main conversation. A chat can still pick its own."/>
      <div style={pickerRow}>
        <select
          aria-label="Main chat agent"
          value={mainChat?.agent ?? ''}
          onChange={e => { if (e.target.value) updateMainAgent(e.target.value) }}
          style={{ ...selectStyle, width: 130 }}
        >
          {!mainChat && <option value="">Select Agent</option>}
          {AGENT_NAMES.map(a => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          aria-label="Main chat model"
          value={mainChat?.model ?? ''}
          disabled={!mainChat}
          onChange={e => { if (mainChat) updateMainModel(mainChat.agent, e.target.value || undefined) }}
          style={{ ...selectStyle, flex: 1, minWidth: 0 }}
        >
          <option value="">{CLI_DEFAULT_MODEL}</option>
          {modelsFor(mainChat?.agent).map(m => (
            <option key={m.model} value={m.model}>{m.model} [{m.apiType}]</option>
          ))}
        </select>
      </div>

      <Section title="Threads" description="Runs side threads. A smaller model keeps them quick and cheap."/>
      <div style={pickerRow}>
        <select
          aria-label="Thread agent"
          value={threads.agent}
          onChange={e => {
            const nextAgent = e.target.value
            const keepModel = !threads.model || modelsFor(nextAgent || mainChat?.agent).some(m => m.model === threads.model)
            void updateThreads({ agent: nextAgent, model: keepModel ? threads.model : '' })
          }}
          style={{ ...selectStyle, width: 130 }}
        >
          <option value="">Same as main</option>
          {AGENT_NAMES.map(a => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          aria-label="Thread model"
          value={threads.model}
          onChange={e => void updateThreads({ agent: threads.agent, model: e.target.value })}
          style={{ ...selectStyle, flex: 1, minWidth: 0 }}
        >
          <option value="">{threadFollowsMain ? 'Same as main chat' : threadDefault ? `(same as ${threadDefault})` : CLI_DEFAULT_MODEL}</option>
          {modelsFor(threadAgent).map(m => (
            <option key={m.model} value={m.model}>{m.model} [{m.apiType}]</option>
          ))}
        </select>
      </div>

      <Section title="Advisor" description="Picks bots and coordinates teams."/>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 8,
        padding: '8px 12px',
      }}>
        <select
          aria-label="Advisor agent"
          value={advisor.agent}
          onChange={e => {
            const nextAgent = e.target.value
            // Drop the pinned model if it's not compatible with the new agent.
            const want = nextAgent ? AGENT_API_TYPE[nextAgent] : undefined
            const m = models.find(mm => mm.model === advisor.model)
            const keepModel = !advisor.model || !m || modelFitsApiType(m.apiType, want)
            updateAdvisor({ agent: nextAgent, model: keepModel ? advisor.model : '' })
          }}
          style={{ ...selectStyle, width: 130 }}
        >
          <option value="">Select Agent</option>
          {AGENT_NAMES.map(a => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          aria-label="Advisor model"
          value={advisor.model}
          onChange={e => updateAdvisor({ agent: advisor.agent, model: e.target.value })}
          style={{ ...selectStyle, flex: 1, minWidth: 0 }}
        >
          <option value="">Select Model</option>
          {advisorModels.map(m => (
            <option key={m.model} value={m.model}>{m.model} [{m.apiType}]</option>
          ))}
        </select>
      </div>

      <Section title="Aide" description="Writes summaries and titles."/>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 8,
        padding: '8px 12px',
      }}>
        <select
          aria-label="Aide agent"
          value={aide.agent}
          onChange={e => {
            const nextAgent = e.target.value
            const want = nextAgent ? AGENT_API_TYPE[nextAgent] : undefined
            const m = models.find(mm => mm.model === aide.model)
            const keepModel = !aide.model || !m || modelFitsApiType(m.apiType, want)
            updateAide({ agent: nextAgent, model: keepModel ? aide.model : '' })
          }}
          style={{ ...selectStyle, width: 130 }}
        >
          <option value="">Select Agent</option>
          {AGENT_NAMES.map(a => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          aria-label="Aide model"
          value={aide.model}
          onChange={e => updateAide({ agent: aide.agent, model: e.target.value })}
          style={{ ...selectStyle, flex: 1, minWidth: 0 }}
        >
          <option value="">Select Model</option>
          {aideModels.map(m => (
            <option key={m.model} value={m.model}>{m.model} [{m.apiType}]</option>
          ))}
        </select>
      </div>

      <Section title="Models" right={
        <button onClick={() => setCreating(true)} style={pillButton('primary')} disabled={creating}>+ Add</button>
      }/>
      {creating && (
        <ModelRow
          entry={{ apiType: 'anthropic', model: '' }}
          apis={apis}
          providers={providers}
          isNew
          onSave={saveModel}
          onCancel={() => setCreating(false)}
          onCreateKey={createKey}
        />
      )}
      {models.length === 0 && !creating && (
        <div style={{ color: C.fg3, fontSize: 12, padding: '16px 0' }}>No models yet. Click + Add to create one.</div>
      )}
      {[...models]
        .sort((a, b) => a.apiType.localeCompare(b.apiType) || a.model.localeCompare(b.model))
        .map(m => <ModelRow key={m.model} entry={m} apis={apis} providers={providers} onSave={saveModel} onDelete={deleteModel} onCreateKey={createKey}/>)}

      <Section title="Agent fallback" right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: C.fg3, fontSize: 12 }}>{fallback.enabled ? 'Enabled' : 'Disabled'}</span>
          <Toggle on={fallback.enabled} onChange={enabled => updateFallback({ ...fallback, enabled })}/>
        </div>
      }/>
      <div style={{ color: C.fg3, fontSize: 12, marginBottom: 8 }}>
        Row 1 is the default agent + model. When fallback is enabled and a request fails, the gateway tries each subsequent row in order. Drag to reorder.
      </div>
      <FallbackList
        order={fallback.order}
        models={models}
        enabledAgents={enabledAgents}
        onChange={next => updateFallback({ ...fallback, order: next })}
      />
      {!fallback.enabled && (
        <div style={{ color: C.fg3, fontSize: 12, padding: '8px 0' }}>
          Fallback is off — only Row 1 (the default) will run. Failures surface as errors instead of trying the rest of the list.
        </div>
      )}

    </div>
  )
}
