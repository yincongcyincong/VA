import { performanceId } from '../desktop/actions.js';
import { listActions as desktopActions } from './catalog.js';
import { ControlError, request as desktopRequest } from './control.js';
import { startDesktop as launchDesktop, takeSelfie as desktopSelfie } from './start.js';

const invalid = message => new ControlError('INVALID_ARGUMENTS', message);

async function readCommand(input) {
  const chunks = [];
  let length = 0;
  for await (const chunk of input) {
    length += chunk.length;
    if (length > 8192) throw invalid('机器人请求超过 8 KB。');
    chunks.push(chunk);
  }
  try {
    const command = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!command || typeof command !== 'object' || Array.isArray(command)) throw new Error();
    return command;
  } catch {
    throw invalid('请从 stdin 传入一个 JSON 对象。');
  }
}

function expressionParam(command) {
  const { expression } = command;
  if (expression !== undefined && (typeof expression !== 'string' || !performanceId.test(expression))) {
    throw invalid('请提供有效的表情编号。');
  }
  return { expression };
}

export async function runBotBridge({ input = process.stdin, ...options } = {}) {
  return executeBotCommand(await readCommand(input), { startDesktop: launchDesktop, ...options });
}

export async function executeBotCommand(command, { request = desktopRequest, startDesktop,
  takeSelfie = desktopSelfie, listActions = desktopActions } = {}) {
  async function withDesktop(payload) {
    try {
      return await request(payload);
    } catch (error) {
      if (!startDesktop || !['NOT_RUNNING', 'NOT_READY'].includes(error.code)) throw error;
      await startDesktop();
      return await request(payload);
    }
  }
  switch (command.op) {
    case 'actions': return listActions();
    case 'status': {
      const state = await request({ type: 'status' }).catch(error => {
        if (error.code !== 'NOT_RUNNING') throw error;
        return { state: 'off', visible: false };
      });
      const { state: status, visible, scale, view, character, performance } = state;
      return { state: status, visible, scale, view, character, action: performance?.action ?? null };
    }
    case 'events': {
      if (!['astrbot', 'openclaw'].includes(command.platform) ||
          (command.cursor !== undefined && (typeof command.cursor !== 'string' || command.cursor.length > 120))) {
        throw invalid('频道事件请求无效。');
      }
      return await request({ type: 'bot-events', platform: command.platform, cursor: command.cursor })
        .catch(error => {
          if (error.code !== 'NOT_RUNNING') throw error;
          return { route: null, events: [] };
        });
    }
    case 'chat':
      if (!['astrbot', 'openclaw'].includes(command.platform) || typeof command.conversation !== 'string' ||
          !command.conversation.trim() || command.conversation.length > 240 || typeof command.text !== 'string' ||
          !command.text.trim() || command.text.length > 1500) throw invalid('请提供对话会话和 1–1500 字的消息。');
      return await withDesktop({
        type: 'bot-chat', platform: command.platform, conversation: command.conversation, text: command.text,
      });
    case 'present':
      return await request({ type: 'bot-present', platform: command.platform, origin: command.origin, text: command.text })
        .catch(error => {
          if (error.code === 'NOT_RUNNING') return { accepted: false };
          throw error;
        });
    case 'input':
      return await request({ type: 'bot-input', platform: command.platform, origin: command.origin, text: command.text })
        .catch(error => {
          if (error.code === 'NOT_RUNNING') return { accepted: false };
          throw error;
        });
    case 'route':
      return await request({ type: 'bot-route', platform: command.platform }).catch(error => {
        if (error.code === 'NOT_RUNNING') return { route: null };
        throw error;
      });
    case 'prompt':
      return await request({ type: 'bot-prompt', platform: command.platform, origin: command.origin }).catch(error => {
        if (error.code === 'NOT_RUNNING') return { accepted: false };
        throw error;
      });
    case 'say': {
      const { speech } = command;
      if (typeof speech !== 'string' || speech.length > 300 || !speech.trim()) throw invalid('请提供 1–300 字的台词。');
      return await withDesktop({ type: 'bot-perform', platform: command.platform, speech, ...expressionParam(command), wait: false });
    }
    case 'perform': {
      const params = expressionParam(command);
      if (typeof command.action !== 'string' || !performanceId.test(command.action) || command.action === 'idle') {
        throw invalid('请指定有效的动作。');
      }
      return await withDesktop({ type: 'bot-perform', platform: command.platform, action: command.action, ...params, wait: false });
    }
    case 'selfie': {
      const { action } = command;
      if (action !== undefined && (typeof action !== 'string' || !performanceId.test(action))) {
        throw invalid('请提供有效的动作编号。');
      }
      const { png, ...result } = await takeSelfie({ action, ...expressionParam(command), bot: true, platform: command.platform });
      return { ...result, image: { mimeType: 'image/png', data: png } };
    }
    case 'view':
      if (!['full', 'portrait'].includes(command.mode)) throw invalid('视角可选 full 或 portrait。');
      return await withDesktop({ type: 'view', platform: command.platform, mode: command.mode });
    default:
      throw invalid('未知的机器人操作。');
  }
}
