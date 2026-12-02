import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ApiServer } from './health';

/**
 * The HTTP server has no login of any kind. What keeps it safe is that it
 * serves nothing sensitive, answers no foreign browser origin, and listens on
 * this machine only.
 */
describe('ApiServer surface', () => {
  let server: ApiServer;
  let port: number;
  let allowedOrigins: string[];
  let updates: number;

  const fakeStatus = () => ({
    status: 'healthy' as const,
    uptime: 1,
    timestamp: 'now',
    channels: { telegram: false, discord: false, imessage: false },
    stats: { messagesProcessed: 0, activeConversations: 0, errors: 0 },
  });

  const fakeConfigManager = () => ({
    get: () => ({
      gateway: { port: 0 },
      channels: { telegram: { enabled: true, botToken: 'bot-secret' } },
      apiKeys: [{ name: 'anthropic', apiKey: 'sk-super-secret' }],
      // A leftover setting from when the bind address could be changed.
      api: { bindHost: '0.0.0.0' },
    }),
    getApiAllowedOrigins: () => allowedOrigins,
    update: () => { updates++; },
    getResolvedVoiceConfig: () => undefined,
  }) as any;

  const url = (p: string) => `http://127.0.0.1:${port}${p}`;
  // fetch().json() is typed `unknown`; these are our own responses.
  const json = async (res: Response): Promise<any> => res.json();

  beforeEach(async () => {
    allowedOrigins = [];
    updates = 0;
    // Port 0 lets the OS pick; read back what it chose.
    server = new ApiServer(0, fakeStatus, fakeConfigManager());
    await server.start();
    port = (server as any).server.address().port;
  });

  afterEach(async () => {
    await server.stop();
  });

  it('serves /health', async () => {
    const res = await fetch(url('/health'));
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe('healthy');
  });

  const auth = { Authorization: 'Bearer codey_anything' };
  for (const [name, headers] of [['without', {}], ['with', auth]] as const) {
    it(`/config is gone, ${name} an Authorization header`, async () => {
      const read = await fetch(url('/config'), { headers });
      expect(read.status).toBe(404);
      expect(await read.text()).not.toContain('sk-super-secret');

      const write = await fetch(url('/config'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{"gateway":{"port":1}}',
      });
      expect(write.status).toBe(404);
      expect(updates).toBe(0);
    });

    it(`nothing answers under /v1/, ${name} an Authorization header`, async () => {
      expect((await fetch(url('/v1/prompt'), { method: 'POST', headers })).status).toBe(404);
      expect((await fetch(url('/v1/models'), { headers })).status).toBe(404);
    });
  }

  it('reflects a configured origin and no other', async () => {
    allowedOrigins = ['https://app.example'];
    const ok = await fetch(url('/health'), { headers: { Origin: 'https://app.example' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.example');
    const other = await fetch(url('/health'), { headers: { Origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('never sends a wildcard CORS header', async () => {
    const res = await fetch(url('/health'), { headers: { Origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('binds loopback, whatever the config says', async () => {
    expect((server as any).server.address().address).toBe('127.0.0.1');
  });
});
