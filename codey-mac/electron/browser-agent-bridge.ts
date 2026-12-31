import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import { randomBytes } from 'crypto'
import { AsyncLocalStorage } from 'async_hooks'
import type { BrowserController, BrowserLoginStatus } from './browser-controller'
import { chatTurnKey } from '../../packages/core/src/chat-tasks'
import { levelForCommand, type BrowserControlRequest } from './browser-control-permission'
import type { ChromeCompanionBridge, ChromePageActionName } from './chrome-companion'

const CHROME_PAGE_ACTIONS: readonly ChromePageActionName[] = ['click', 'fill', 'select', 'check', 'press']

type BridgeController = Pick<
  BrowserController,
  'navigate' | 'getPageContext' | 'capturePage' | 'getViewport' | 'snapshotInteractive' | 'follow' | 'click' | 'fill'
  | 'clickAt' | 'drag' | 'select' | 'check' | 'press' | 'hover' | 'scroll' | 'scrollAt'
  | 'waitFor' | 'upload' | 'listDownloads' | 'waitForDownload' | 'submit'
  | 'getLoginStatus'
  | 'getState' | 'back' | 'forward' | 'reload' | 'listTabs' | 'newTab' | 'switchTab' | 'closeTab'
  | 'listProfiles' | 'currentTabProfile' | 'isActiveProfile' | 'chromeBindingForProfile' | 'saveProfile' | 'importProfile' | 'setActiveProfile' | 'deleteProfile'
>

type CompanionController = Pick<ChromeCompanionBridge, 'status' | 'activeTab' | 'snapshot' | 'navigate' | 'act'>

export interface BrowserAgentBridgeInfo {
  socketPath: string
  token: string
  chromeToken: string
}

export interface BrowserLoginWaitEvent {
  id: string
  chatId: string
  /** Set when the turn that waits runs in a thread of that chat. */
  threadId?: string
  status: 'watching' | 'changed' | 'expired'
  startedAt: number
  expiresAt: number
  url: string
  title: string
  reason?: string
}

interface LoginWatch {
  event: BrowserLoginWaitEvent
  baseline: BrowserLoginStatus
  timer: NodeJS.Timeout | null
  candidateKey: string | null
  stableChecks: number
  polling: boolean
}

function json(res: http.ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return await new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
      body += chunk
      if (body.length > 64 * 1024) reject(new Error('Request is too large'))
    })
    req.on('end', () => {
      if (!body) return resolve({})
      try { resolve(JSON.parse(body)) }
      catch { reject(new Error('Invalid JSON')) }
    })
    req.on('error', reject)
  })
}

/** Private local bridge used by coding-agent shell tools. */
export class BrowserAgentBridge {
  private server: http.Server | null = null
  private info: BrowserAgentBridgeInfo | null = null
  private operationTail: Promise<void> = Promise.resolve()
  // The profile a `--profile` request asked for, carried through that request's
  // async context so a route that creates a tab can open it on that profile's
  // jar without every route having to thread the name through.
  private readonly profileScope = new AsyncLocalStorage<{ name: string }>()
  /** One per conversation: the main chat and a thread can both be waiting. */
  private loginWatches = new Map<string, LoginWatch>()
  private loginWatchSequence = 0

  constructor(
    private readonly controller: BridgeController,
    private readonly onAgentOpen: (url: string) => void,
    private readonly requestControl: (request: BrowserControlRequest) => Promise<boolean> = async () => false,
    private readonly onLoginWait: (event: BrowserLoginWaitEvent) => void = () => {},
    private readonly loginPollIntervalMs = 2000,
    private readonly companion?: CompanionController,
  ) {}

  /** The Chrome profile ID a `--profile <name>` command targets, or null when
   *  the caller passed no `--profile` (the companion then falls back to the
   *  current tab). An inactive or unbound profile fails with a named error. */
  private chromeTarget(): string | null {
    const name = this.profileScope.getStore()?.name
    if (!name) return null
    if (!this.controller.isActiveProfile(name)) throw new Error(`Profile "${name}" is not active`)
    const binding = this.controller.chromeBindingForProfile(name)
    if (!binding) throw new Error(`Profile "${name}" is not linked to a Chrome profile`)
    return binding.profileId
  }

  async start(): Promise<BrowserAgentBridgeInfo> {
    if (this.info) return this.info

    const token = randomBytes(32).toString('hex')
    const chromeToken = randomBytes(32).toString('hex')
    const socketPath = path.join(os.tmpdir(), `cyb-${process.pid}-${randomBytes(5).toString('hex')}.sock`)
    const server = http.createServer((req, res) => { void this.handle(req, res, token, chromeToken) })
    this.server = server

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error)
      server.once('error', onError)
      server.listen(socketPath, () => {
        server.removeListener('error', onError)
        resolve()
      })
    })
    try { fs.chmodSync(socketPath, 0o600) } catch { /* best-effort socket permissions */ }
    this.info = { socketPath, token, chromeToken }
    return this.info
  }

  async stop(): Promise<void> {
    const server = this.server
    const socketPath = this.info?.socketPath
    this.server = null
    this.info = null
    for (const watch of this.loginWatches.values()) {
      if (watch.timer) clearTimeout(watch.timer)
    }
    this.loginWatches.clear()
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
    if (socketPath) {
      try { fs.unlinkSync(socketPath) } catch { /* already removed */ }
    }
  }

  private async handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    browserToken: string,
    chromeToken: string,
  ): Promise<void> {
    const route = (req.url || '/').split('?')[0]
    const expectedToken = route.startsWith('/chrome/') ? chromeToken : browserToken
    if (req.headers.authorization !== `Bearer ${expectedToken}`) {
      json(res, 401, { error: 'Unauthorized' })
      return
    }
    try {
      // An agent can target a specific browser profile by passing
      // `--profile <name>` to the CLI, which forwards it here. Naming a profile
      // no longer switches the browser: each profile has its own session jar, so
      // the request's tab simply opens on that jar and nothing else is
      // disturbed - which is why there is nothing left to approve.
      const requestedProfile = typeof req.headers['x-codey-profile'] === 'string'
        ? (req.headers['x-codey-profile'] as string).trim()
        : ''
      if (requestedProfile) {
        this.profileScope.enterWith({ name: requestedProfile })
      }
      if (req.method === 'POST' && route === '/open') {
        const body = await readJson(req)
        const url = typeof body.url === 'string' ? body.url : ''
        if (!url.trim()) throw new Error('A URL or search query is required')
        json(res, 200, await this.exclusive(async () => {
          this.onAgentOpen(url)
          return await this.controller.navigate(url)
        }))
        return
      }
      if (req.method === 'POST' && route === '/open-view') {
        const body = await readJson(req)
        const url = typeof body.url === 'string' ? body.url : ''
        if (!url.trim()) throw new Error('A URL or search query is required')
        json(res, 200, await this.exclusive(async () => {
          this.onAgentOpen(url)
          await this.controller.navigate(url)
          return await this.controller.getPageContext()
        }))
        return
      }
      if (req.method === 'GET' && route === '/view') {
        json(res, 200, await this.exclusive(() => this.controller.getPageContext()))
        return
      }
      if (req.method === 'GET' && route === '/screenshot') {
        const { png, viewport } = await this.exclusive(async () => ({
          png: await this.controller.capturePage(),
          viewport: await this.controller.getViewport(),
        }))
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': png.length,
          'Cache-Control': 'no-store',
          'X-Codey-Viewport-Width': viewport.width,
          'X-Codey-Viewport-Height': viewport.height,
          'X-Codey-Device-Scale-Factor': viewport.deviceScaleFactor,
        })
        res.end(png)
        return
      }
      if (req.method === 'GET' && route === '/snapshot') {
        json(res, 200, await this.exclusive(() => this.controller.snapshotInteractive()))
        return
      }
      if (req.method === 'GET' && route === '/viewport') {
        json(res, 200, await this.exclusive(() => this.controller.getViewport()))
        return
      }
      if (req.method === 'GET' && route === '/state') {
        json(res, 200, { ...this.controller.getState(), profile: this.controller.currentTabProfile() })
        return
      }
      if (req.method === 'POST' && route === '/wait-login') {
        const body = await readJson(req)
        const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : ''
        if (!chatId) throw new Error('Login waiting is only available from a Codey chat')
        const current = this.controller.getState()
        this.onAgentOpen(current.url)
        json(res, 200, await this.startLoginWait(chatId, Number(body.timeoutMs) || 300000, typeof body.threadId === 'string' && body.threadId.trim() || undefined))
        return
      }
      if (req.method === 'GET' && route === '/downloads') {
        json(res, 200, this.controller.listDownloads())
        return
      }
      if (req.method === 'GET' && route === '/tabs') {
        json(res, 200, this.controller.listTabs())
        return
      }
      if (req.method === 'POST' && route === '/tab/new') {
        const body = await readJson(req)
        const url = String(body.url || 'about:blank')
        json(res, 200, await this.exclusive(async () => {
          this.onAgentOpen(url)
          return await this.controller.newTab(url, this.profileScope.getStore()?.name ?? this.controller.currentTabProfile())
        }))
        return
      }
      if (req.method === 'POST' && route === '/tab/switch') {
        const body = await readJson(req)
        json(res, 200, await this.exclusive(() => {
          const state = this.controller.switchTab(String(body.id || ''))
          this.onAgentOpen(state.url)
          return state
        }))
        return
      }
      if (req.method === 'POST' && route === '/tab/close') {
        const body = await readJson(req)
        json(res, 200, await this.exclusive(() => this.controller.closeTab(String(body.id || ''))))
        return
      }
      if (req.method === 'POST' && route === '/wait-download') {
        const body = await readJson(req)
        json(res, 200, await this.controller.waitForDownload(Number(body.timeoutMs) || 60000))
        return
      }
      if (req.method === 'POST' && route === '/back') {
        json(res, 200, await this.exclusive(() => this.controller.back()))
        return
      }
      if (req.method === 'POST' && route === '/forward') {
        json(res, 200, await this.exclusive(() => this.controller.forward()))
        return
      }
      if (req.method === 'POST' && route === '/reload') {
        json(res, 200, await this.exclusive(() => this.controller.reload()))
        return
      }
      if (req.method === 'POST' && route === '/click') {
        const body = await readJson(req)
        const ref = String(body.ref || '')
        const followed = await this.exclusive(() => this.controller.follow(ref))
        json(res, 200, followed ?? await this.controlled('click', () => this.controller.click(ref)))
        return
      }
      if (req.method === 'POST' && route === '/click-at') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('click-at', () => this.controller.clickAt(
          Number(body.x), Number(body.y), Number(body.clickCount) || 1,
        )))
        return
      }
      if (req.method === 'POST' && route === '/drag') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('drag', () => this.controller.drag(
          Number(body.fromX), Number(body.fromY), Number(body.toX), Number(body.toY), Number(body.steps) || 12,
        )))
        return
      }
      if (req.method === 'POST' && route === '/fill') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('fill', () => this.controller.fill(String(body.ref || ''), String(body.value ?? ''))))
        return
      }
      if (req.method === 'POST' && route === '/upload') {
        const body = await readJson(req)
        const files = Array.isArray(body.files) ? body.files.map(file => String(file)) : []
        json(res, 200, await this.controlled('upload', () => this.controller.upload(String(body.ref || ''), files)))
        return
      }
      if (req.method === 'POST' && route === '/select') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('select', () => this.controller.select(String(body.ref || ''), String(body.value ?? ''))))
        return
      }
      if (req.method === 'POST' && route === '/check') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('check', () => this.controller.check(String(body.ref || ''), body.checked !== false)))
        return
      }
      if (req.method === 'POST' && route === '/press') {
        const body = await readJson(req)
        const ref = typeof body.ref === 'string' && body.ref ? body.ref : undefined
        json(res, 200, await this.controlled('press', () => this.controller.press(String(body.key || ''), ref)))
        return
      }
      if (req.method === 'POST' && route === '/hover') {
        const body = await readJson(req)
        json(res, 200, await this.exclusive(() => this.controller.hover(String(body.ref || ''))))
        return
      }
      if (req.method === 'POST' && route === '/scroll') {
        const body = await readJson(req)
        json(res, 200, await this.exclusive(() => this.controller.scroll(Number(body.deltaY) || 0, Number(body.deltaX) || 0)))
        return
      }
      if (req.method === 'POST' && route === '/scroll-at') {
        const body = await readJson(req)
        json(res, 200, await this.exclusive(() => this.controller.scrollAt(
          Number(body.x), Number(body.y), Number(body.deltaY) || 0, Number(body.deltaX) || 0,
        )))
        return
      }
      if (req.method === 'POST' && route === '/wait') {
        const body = await readJson(req)
        json(res, 200, await this.controller.waitFor({
          kind: String(body.kind || '') as 'ref' | 'text' | 'url' | 'title',
          value: String(body.value || ''),
          state: body.state ? String(body.state) as 'visible' | 'hidden' | 'enabled' : undefined,
          timeoutMs: Number(body.timeoutMs) || undefined,
        }))
        return
      }
      if (req.method === 'POST' && route === '/submit') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('submit', () => this.controller.submit(String(body.ref || ''))))
        return
      }
      // ── Real Chrome companion ─────────────────────────────────────────
      // These commands use the explicitly paired Chrome extension instead of
      // the embedded Electron browser. Page reads remain origin-scoped by the
      // extension's optional host permissions.
      if (req.method === 'GET' && route === '/chrome/status') {
        if (!this.companion) throw new Error('Chrome companion is unavailable')
        json(res, 200, this.companion.status())
        return
      }
      if (req.method === 'GET' && route === '/chrome/tab') {
        if (!this.companion) throw new Error('Chrome companion is unavailable')
        const target = this.chromeTarget()
        json(res, 200, await this.companion.activeTab(target))
        return
      }
      if (req.method === 'GET' && route === '/chrome/view') {
        if (!this.companion) throw new Error('Chrome companion is unavailable')
        const target = this.chromeTarget()
        json(res, 200, await this.companion.snapshot(target))
        return
      }
      if (req.method === 'POST' && route === '/chrome/open') {
        if (!this.companion) throw new Error('Chrome companion is unavailable')
        const body = await readJson(req)
        const target = this.chromeTarget()
        json(res, 200, await this.companion.navigate(String(body.url || ''), target))
        return
      }
      // Acting on the real Chrome page. Navigation above only moves the tab;
      // everything here changes page state, so each one asks the user first.
      for (const action of CHROME_PAGE_ACTIONS) {
        if (req.method === 'POST' && route === `/chrome/${action}`) {
          const body = await readJson(req)
          const ref = String(body.ref || '')
          const value = body.value === undefined ? undefined : String(body.value)
          const target = this.chromeTarget()
          json(res, 200, await this.controlledChrome(action, () => this.companion!.act(action, ref, value, target)))
          return
        }
      }
      // ── Profiles ──────────────────────────────────────────────────────
      if (req.method === 'GET' && route === '/profiles') {
        json(res, 200, { active: this.controller.currentTabProfile(), profiles: await this.controller.listProfiles() })
        return
      }
      if (req.method === 'POST' && route === '/profile/save') {
        const body = await readJson(req)
        json(res, 200, await this.exclusive(() => this.controller.saveProfile(String(body.name || ''))))
        return
      }
      if (req.method === 'POST' && route === '/profile/import') {
        const body = await readJson(req)
        const source = body.source
        const name = String(body.name || '')
        const activate = body.activate !== false
        const operation = async () => {
          if (typeof source === 'object' && source !== null && 'path' in source) {
            const filePath = String((source as Record<string, unknown>).path || '')
            if (!filePath) throw new Error('A profile source path is required')
            const derived = name || path.basename(filePath).replace(/\.json$/i, '')
            return await this.controller.importProfile(derived, { path: filePath }, activate)
          }
          if (typeof source === 'object' && source !== null && 'json' in source) {
            if (!name) throw new Error('A profile name is required when importing JSON text')
            return await this.controller.importProfile(name, { json: String((source as Record<string, unknown>).json || '') }, activate)
          }
          throw new Error('profile import needs a source: { path } or { json }')
        }
        // An import lands in that profile's own jar, so it replaces nothing a
        // user can see and needs no approval; `activate` only adds it to the
        // enabled set.
        json(res, 200, await this.exclusive(operation))
        return
      }
      if (req.method === 'POST' && route === '/profile/activate') {
        const body = await readJson(req)
        json(res, 200, await this.controller.setActiveProfile(String(body.name || ''), body.enabled !== false))
        return
      }
      if (req.method === 'POST' && route === '/profile/delete') {
        const body = await readJson(req)
        json(res, 200, await this.controlled('delete-profile', () => this.controller.deleteProfile(String(body.name || ''))))
        return
      }
      json(res, 404, { error: 'Unknown browser command' })
    } catch (error) {
      const denied = error instanceof BrowserControlDeniedError
      json(res, denied ? 403 : 400, {
        error: error instanceof Error ? error.message : String(error),
        ...(denied ? { code: 'browser_control_denied' } : {}),
      })
    }
  }

  /** Run `operation` as the browser's only in-flight operation, so two agents
   *  driving the same tab cannot interleave their steps. */
  private async exclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    const run = async (): Promise<T> => await operation()
    const result = this.operationTail.then(run, run)
    this.operationTail = result.then(() => undefined, () => undefined)
    return await result
  }

  private async controlled<T>(command: string, operation: () => Promise<T> | T): Promise<T> {
    const approved = await this.requestControl({
      command,
      url: this.controller.getState().url,
      surface: 'browser',
      level: levelForCommand(command),
    })
    if (!approved) throw new BrowserControlDeniedError()
    return await this.exclusive(operation)
  }

  /**
   * The Chrome twin of `controlled`. It asks about the real Chrome tab's URL
   * rather than the embedded browser's, and deliberately skips `exclusive` -
   * that lock serialises the embedded browser, and Chrome is a separate target.
   */
  private async controlledChrome<T>(command: string, operation: () => Promise<T>): Promise<T> {
    if (!this.companion) throw new Error('Chrome companion is unavailable')
    const tab = await this.companion.activeTab()
    const approved = await this.requestControl({
      command: `chrome ${command}`,
      url: tab.url,
      surface: 'chrome',
      level: levelForCommand(command),
    })
    if (!approved) throw new BrowserControlDeniedError()
    return await operation()
  }

  private async startLoginWait(chatId: string, requestedTimeoutMs: number, threadId?: string): Promise<BrowserLoginWaitEvent> {
    const timeoutMs = Math.max(10000, Math.min(15 * 60 * 1000, Math.round(requestedTimeoutMs)))
    const baseline = await this.exclusive(() => this.controller.getLoginStatus())
    if (baseline.loggedInLikely && !baseline.authLikely) {
      throw new Error('The current page already appears to be signed in; retry the website step now')
    }

    const existing = this.loginWatches.get(chatTurnKey(chatId, threadId))
    if (existing?.timer) clearTimeout(existing.timer)

    const startedAt = Date.now()
    const event: BrowserLoginWaitEvent = {
      id: `login-${process.pid}-${++this.loginWatchSequence}`,
      chatId,
      ...(threadId ? { threadId } : {}),
      status: 'watching',
      startedAt,
      expiresAt: startedAt + timeoutMs,
      url: baseline.url,
      title: baseline.title,
    }
    const watch: LoginWatch = {
      event,
      baseline,
      timer: null,
      candidateKey: null,
      stableChecks: 0,
      polling: false,
    }
    this.loginWatches.set(watchKey(watch), watch)
    this.emitLoginWait(event)
    this.scheduleLoginPoll(watch)
    return event
  }

  private scheduleLoginPoll(watch: LoginWatch): void {
    const remaining = watch.event.expiresAt - Date.now()
    if (remaining <= 0) {
      this.finishLoginWait(watch, 'expired', watch.baseline, 'timeout')
      return
    }
    watch.timer = setTimeout(() => { void this.pollLoginWait(watch) }, Math.min(this.loginPollIntervalMs, remaining))
  }

  private async pollLoginWait(watch: LoginWatch): Promise<void> {
    if (this.loginWatches.get(watchKey(watch)) !== watch || watch.polling) return
    if (Date.now() >= watch.event.expiresAt) {
      this.finishLoginWait(watch, 'expired', watch.baseline, 'timeout')
      return
    }
    watch.polling = true
    try {
      const current = await this.exclusive(() => this.controller.getLoginStatus(watch.baseline.tabId))
      const changed = !current.loading && (
        current.loggedInLikely
        || (watch.baseline.authLikely && !current.authLikely)
        || (!watch.baseline.authLikely && current.statusKey !== watch.baseline.statusKey)
      )
      if (!changed) {
        watch.candidateKey = null
        watch.stableChecks = 0
      } else if (watch.candidateKey === current.statusKey) {
        watch.stableChecks += 1
      } else {
        watch.candidateKey = current.statusKey
        watch.stableChecks = 1
      }
      // A redirect can briefly render an empty document between identity
      // provider and destination. Requiring the same settled state twice
      // avoids resuming the chat in the middle of that transition.
      if (watch.stableChecks >= 2) {
        this.finishLoginWait(watch, 'changed', current, current.loggedInLikely ? 'signed-in' : 'status-changed')
        return
      }
    } catch (error) {
      this.finishLoginWait(
        watch,
        'expired',
        watch.baseline,
        error instanceof Error ? error.message : 'The login page is no longer available',
      )
      return
    } finally {
      watch.polling = false
    }
    this.scheduleLoginPoll(watch)
  }

  private finishLoginWait(
    watch: LoginWatch,
    status: 'changed' | 'expired',
    page: BrowserLoginStatus,
    reason: string,
  ): void {
    if (this.loginWatches.get(watchKey(watch)) !== watch) return
    if (watch.timer) clearTimeout(watch.timer)
    this.loginWatches.delete(watchKey(watch))
    this.emitLoginWait({
      ...watch.event,
      status,
      url: page.url,
      title: page.title,
      reason,
    })
  }

  private emitLoginWait(event: BrowserLoginWaitEvent): void {
    try { this.onLoginWait({ ...event }) } catch { /* observer errors must not stop the bridge */ }
  }
}

const watchKey = (watch: LoginWatch) => chatTurnKey(watch.event.chatId, watch.event.threadId)

class BrowserControlDeniedError extends Error {
  constructor() {
    super('The user did not approve full browser control')
  }
}
