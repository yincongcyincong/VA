import { execFile } from 'node:child_process';
import { ControlError } from '../lib/control.js';
import { errorCode } from '../lib/logger.js';
import { translate } from './i18n.js';

export function callDoubaoClient(binary, command) {
  return new Promise((resolve, reject) => {
    const child = execFile(binary, { timeout: 5000, maxBuffer: 24_000 }, (error, stdout) => {
      if (error) {
        reject(error.killed
          ? new ControlError('CLIENT_TIMEOUT', '读取豆包窗口超时。请确认豆包已打开对话，再重试。')
          : new ControlError('CLIENT_HELPER', '无法运行豆包客户端助手。请使用新版 VA，或用 make dev 启动。'));
        return;
      }
      let result;
      try { result = JSON.parse(stdout); } catch {}
      if (!result?.ok) {
        reject(new ControlError(result?.code ?? 'CLIENT_HELPER', result?.message ?? '无法读取豆包客户端。'));
      } else {
        resolve(result.data);
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(command));
  });
}

export function createDoubaoClient({ request, onChange, onReply, onInput }) {
  let binding;
  let bindingRevision = 0;
  let timer;
  let pending;
  let history = [];
  let problem = '';
  let problemCode;

  function finish(error, result) {
    if (!pending) return;
    const { resolve, reject, timeout } = pending;
    pending = undefined;
    clearTimeout(timeout);
    if (error) reject(error);
    else resolve(result);
    onChange();
  }

  function cancel() {
    finish(new ControlError('CANCELED', '已停止等待豆包回复。'));
  }

  function observe(bound) {
    timer = setTimeout(async () => {
      if (binding !== bound) return;
      try {
        const first = bound.firstMessage;
        if (first && Date.now() >= first.expires) bound.firstMessage = undefined;
        const message = await request({ op: 'inspect', route: bound.route,
          ...(bound.firstMessage && { text: bound.firstMessage.text }) });
        if (binding !== bound) return;
        const assignedRoute = bound.firstMessage && message.provisional === false && message.route !== bound.route;
        if (assignedRoute) {
          bound.route = message.route;
          bound.title = message.title;
          bound.provisional = false;
          bound.firstMessage = undefined;
        }
        const changed = assignedRoute || problem !== '';
        problem = '';
        problemCode = undefined;
        const turn = message.userTurn;
        if (turn?.text && (turn.text !== bound.userTurn?.text || (turn.id && turn.id !== bound.userTurn?.id))) {
          bound.userTurn = turn;
          if (turn.text !== pending?.wireText) onInput(turn.text);
        }
        if (message.reply && message.reply !== bound.lastReply && (!pending || pending.delivered)) {
          bound.lastReply = message.reply;
          history = [...history, { message: pending?.message, reply: message.reply }].slice(-20);
          const trace = pending?.trace;
          finish(null, { reply: message.reply });
          onReply(message.reply, ...(trace ? [trace] : []));
          onChange();
        } else if (changed) onChange();
      } catch (error) {
        if (binding === bound && problem !== error.message) {
          problem = error.message;
          problemCode = errorCode(error);
          onChange();
        }
      } finally {
        if (binding === bound) observe(bound);
      }
    }, 1000);
  }

  function unbind() {
    bindingRevision++;
    binding = undefined;
    clearTimeout(timer);
    problem = '';
    problemCode = undefined;
    history = [];
    cancel();
  }

  async function bind(isActive, keepExisting = false) {
    const revision = bindingRevision;
    const current = await request({ op: 'inspect' });
    if (!isActive() || revision !== bindingRevision) throw new ControlError('CANCELED', '已取消绑定。');
    if (keepExisting && binding?.route === current.route) return;
    unbind();
    binding = { route: current.route, title: current.title, provisional: current.provisional === true,
      lastReply: current.reply, userTurn: current.userTurn };
    observe(binding);
  }

  return {
    state: () => ({ history, busy: Boolean(pending),
      client: { title: binding?.title, problem, problemCode, contextSent: Boolean(binding?.context) } }),
    bind,
    async ensureBinding(isActive, useCurrent = false) {
      if (!binding || useCurrent) await bind(isActive, true);
    },
    unbind,
    cancel,
    noteDance(count, label) {
      if (binding) binding.danceNotice = { count, label };
    },
    async read() {
      if (!binding) throw new ControlError('CLIENT_ROUTE', '请先绑定豆包对话。');
      await request({ op: 'read', route: binding.route });
    },
    async send(text, { context, sync, trace, onDelivered, language } = {}) {
      const bound = binding;
      if (!bound) throw new ControlError('CLIENT_ROUTE', '请先绑定豆包对话。');
      if (!sync && (typeof text !== 'string' || !text.trim() || text.length > 2200)) {
        throw new ControlError('INVALID_REQUEST', '请输入 1–2200 字的消息。');
      }
      if (pending) throw new ControlError('BUSY', '还在等豆包回复。');
      const copy = (source, ...values) => translate(language, source, ...values);
      const voiceSync = sync === 'voice';
      const message = voiceSync ? copy('同步豆包通话提示词') : sync ? copy('同步 VA 角色能力') : text.trim();
      const includeContext = context && (sync || context !== bound.context);
      const notice = voiceSync ? undefined : bound.danceNotice;
      const detail = notice
        ? copy('【VA 动作反馈】VA 已收到上一条跳舞请求，并在本机安排 {0} 段{1}。', notice.count,
          notice.label ? copy('「{0}」', copy(notice.label)) : copy('舞蹈'))
        : '';
      const userText = sync ? copy('请用当前角色名简单确认你了解 VA 的动作和表情。') : message;
      const wireText = voiceSync
        ? context
        : includeContext || detail
          ? [includeContext && copy('【VA 角色能力】') + (language === 'en' ? '\n' : '') + context, detail,
            copy('【本轮消息】') + (language === 'en' ? '\n' : '') + userText].filter(Boolean).join('\n\n')
          : userText;
      const result = Promise.withResolvers();
      const job = { message, wireText, trace, ...result, timeout: setTimeout(() => {
        finish(new ControlError('TIMEOUT', '还没读到新回复。请检查豆包对话中消息是否已发送。'));
      }, 65_000) };
      pending = job;
      void request({ op: 'send', route: bound.route, text: wireText }).then(() => {
        if (bound.provisional) bound.firstMessage = { text: wireText, expires: Date.now() + 15_000 };
        if (includeContext) bound.context = context;
        if (bound.danceNotice === notice) bound.danceNotice = undefined;
        if (pending === job) {
          if (voiceSync) return finish(null, { sent: true });
          job.delivered = true;
          onDelivered?.();
        }
        onChange();
      }).catch(error => {
        if (pending === job) finish(error);
      });
      return await result.promise;
    },
  };
}
