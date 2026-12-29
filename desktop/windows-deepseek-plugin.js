import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const name = 'va-windows-bridge';
export const inject = ['sessionController'];

export async function requestWindowsVA(command, { signal, endpoint } = {}) {
  if (signal?.aborted) return;
  if (!endpoint) {
    if (!process.env.APPDATA) return;
    const folder = join(process.env.APPDATA, 'VA Desktop');
    const entries = await readdir(folder).catch(() => []);
    const paths = entries.filter(file => /^control(?:-[a-f0-9]{24})?\.endpoint$/.test(file));
    const replies = await Promise.all(paths.map(file => requestWindowsVA(command, { signal, endpoint: join(folder, file) })));
    return replies.find(reply => reply?.scene && reply.prompt) ?? replies.find(reply => reply?.prompt);
  }
  const id = await readFile(endpoint, 'utf8').catch(() => '');
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id) || signal?.aborted) return;
  return new Promise(resolve => {
    const socket = createConnection({ path: '\\\\.\\pipe\\va-desktop-' + id, signal });
    let buffer = '';
    const finish = result => { clearTimeout(timer); socket.destroy(); resolve(result); };
    const timer = setTimeout(finish, 1500);
    socket.setEncoding('utf8');
    socket.once('error', () => finish());
    socket.once('close', () => finish());
    socket.once('connect', () => socket.write(JSON.stringify(command) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 1024 * 1024) return finish();
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try { const result = JSON.parse(buffer.slice(0, end)); finish(result.ok ? result : undefined); }
      catch { finish(); }
    });
  });
}

export function registerWindowsRole(ctx, request = requestWindowsVA) {
  ctx.inject(['systemPrompt'], host => {
    host.systemPrompt.section({ name, order: 1000, text: '', interpolate: false });
    host.on('system-prompt/assemble', async (_assembly, context, next) => {
      const assembly = await next();
      const session = context.agent?.session ?? context.session;
      if (!/^session-[a-f0-9-]{36}$/iu.test(session?.id ?? '') || session.header?.origin === 'subagent') return assembly;
      const role = await request({ type: 'deepseek-context', sessionId: session.id }, { signal: context.signal });
      return { ...assembly, sections: assembly.sections.map(entry => entry.name === name
        ? { ...entry, text: role?.prompt ?? '' } : entry) };
    });
  });
  ctx.inject(['connection'], host => host.connection.fetch.register({
    path: '/api/va-desktop-navigation', methods: ['GET'], requestBody: 'buffered',
    async fetch(requestObject) {
      if (!requestObject.headers.has('x-va-navigation')) return new Response(null, { status: 403 });
      const done = new URL(requestObject.url).searchParams.get('done');
      const result = await request({ type: 'deepseek-navigation', done });
      const headers = { 'Cache-Control': 'no-store' };
      return result?.navigation ? Response.json(result.navigation, { headers }) : new Response(null, { status: 204, headers });
    },
  }));
}

export async function bridgeTurn(controller, input, requestId, signal) {
  const { sessionId, prompt, message, language } = input;
  const before = await controller.state({ sessionId }, signal);
  if (!Number.isSafeInteger(before?.cursor) || before.cursor < 0) throw new Error('DeepSeek 会话游标无效。');
  if (before.running || before.pendingInput?.length || before.queue?.length) {
    throw Object.assign(new Error('这条 DeepSeek 会话正在处理消息，请稍后再说话。'), { code: 'AGENT_BUSY' });
  }
  let admitted = false;
  let completed = false;
  try {
    signal.throwIfAborted();
  const header = language === 'en' ? 'User message:' : '用户消息：';
  const receipt = await controller.prompt({ requestId, sessionId, mode: 'queue',
    content: [{ type: 'text', text: prompt + '\n\n' + header + '\n' + message }] }, signal);
    admitted = receipt?.accepted === true;
    if (!admitted) throw new Error('DeepSeek 未确认接收消息。');
    while (true) {
      signal.throwIfAborted();
      const result = await controller.wait({ sessionId, afterSeq: before.cursor, timeoutMs: 10_000, maxMessages: 20 }, signal);
      if (result.reason === 'timeout') continue;
      if (result.reason === 'input-required') { await delay(500, undefined, { signal }); continue; }
      if (result.reason !== 'idle') throw new Error('DeepSeek 返回了无效的完成状态。');
      const events = (result.output?.records ?? []).map(record => record.event)
        .filter(event => event?.seq > before.cursor && event.type === 'assistant/message')
        .sort((a, b) => b.seq - a.seq);
      const assistant = events[0]?.data?.message;
      const reply = assistant?.content?.filter(part => part.type === 'text' && typeof part.text === 'string')
        .map(part => part.text).join('\n').trim();
      if (!reply || ['error', 'aborted'].includes(assistant.stopReason)) throw new Error('DeepSeek 本轮未返回完整回复，请在原会话查看错误。');
      completed = true;
      return { reply, sessionId };
    }
  } finally {
    if (admitted && !completed) controller.cancel({ sessionId });
  }
}

export async function startWindowsDeepSeekBridge(controller, endpoint) {
  const pipe = '\\\\.\\pipe\\va-deepseek-' + randomUUID();
  const token = randomBytes(32).toString('hex');
  const busy = new Set();
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    const canceled = new AbortController();
    const signal = AbortSignal.any([canceled.signal, AbortSignal.timeout(75_000)]);
    socket.once('close', () => { sockets.delete(socket); canceled.abort(); });
    socket.setTimeout(80_000, () => socket.destroy());
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', async function receive(chunk) {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 64 * 1024) { socket.destroy(); return; }
      const end = buffer.indexOf('\n');
      if (end === -1) return;
      socket.off('data', receive);
      let sessionId;
      try {
        const request = JSON.parse(buffer.slice(0, end));
        const supplied = Buffer.from(typeof request.token === 'string' ? request.token : '');
        if (supplied.length !== token.length || !timingSafeEqual(supplied, Buffer.from(token))) throw new Error('VA 桥接认证失败。');
        const { input, requestId } = request;
        if (!/^session-[a-f0-9-]{36}$/i.test(input?.sessionId ?? '') ||
            !/^[a-f0-9-]{36}$/i.test(requestId ?? '') || typeof input?.prompt !== 'string' || input.prompt.length > 45_000 ||
            typeof input?.message !== 'string' || !input.message.trim() || input.message.length > 2200) throw new Error('VA 桥接请求无效。');
        if (busy.has(input.sessionId)) throw Object.assign(new Error('这条 DeepSeek 会话正在处理消息。'), { code: 'AGENT_BUSY' });
        sessionId = input.sessionId;
        busy.add(sessionId);
        const result = await bridgeTurn(controller, input, requestId, signal);
        socket.end(JSON.stringify({ ok: true, ...result }) + '\n');
      } catch (error) {
        socket.end(JSON.stringify({ ok: false, error: { code: error.code || 'AGENT_FAILED', message: error.message } }) + '\n');
      } finally { if (sessionId) busy.delete(sessionId); }
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipe, resolve); });
  await mkdir(dirname(endpoint), { recursive: true });
  await writeFile(endpoint, JSON.stringify({ pipe, token }), { mode: 0o600 });
  return async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    const current = await readFile(endpoint, 'utf8').then(JSON.parse).catch(() => undefined);
    if (current?.pipe === pipe) await rm(endpoint, { force: true });
  };
}

export async function apply(ctx, config) {
  if (process.platform !== 'win32') return;
  registerWindowsRole(ctx);
  const close = await startWindowsDeepSeekBridge(ctx.sessionController, config.endpoint);
  ctx.on('dispose', close);
}
