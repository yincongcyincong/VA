import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod/v4';
import { performanceId } from '../desktop/actions.js';
import { listActions } from './catalog.js';
import { profileId, profilePattern, request } from './control.js';
import { startDesktop, takeSelfie } from './start.js';
import { cameraAgents, cameraModelLimit, cameraQuestionLimit } from './camera.js';
import { configCatalog, groupOperations, maxConfigBytes, parseConfigCommand } from './configuration.js';
import { bindCurrentCodex } from './current-codex.js';
import { bindCurrentDeepSeek } from './current-deepseek.js';
import { diagnoseDesktop } from './doctor.js';

const server = new McpServer({ name: 'va-desktop', version: '0.2.0' });
const readOnly = { readOnlyHint: true };
const targetProfile = z.string().regex(profilePattern).optional()
  .describe('目标 VA 角色编号，省略时使用 MCP 启动角色。组队和调度工具填主角色编号。');
const presetId = z.string().regex(performanceId);
const text = data => ({ type: 'text', text: JSON.stringify(data) });

function register(name, config, run) {
  const inputSchema = name === 'va_config_list' ? config.inputSchema : { profile: targetProfile, ...config.inputSchema };
  server.registerTool(name, { ...config, inputSchema }, async ({ profile, ...args }) => {
    try {
      return { content: await run(args, profileId(profile)) };
    } catch (error) {
      return { isError: true, content: [text({ code: error.code || 'ERROR', message: error.message })] };
    }
  });
}

register('va_start', { description: '启动或显示本机桌面角色。' },
  async (_, profile) => [text(await startDesktop({ profile }))]);
register('va_status', { description: '查看角色是否已加载、可见或正在表演。', annotations: readOnly },
  async (_, profile) => [text(await request({ type: 'status' }, profile))]);
register('va_doctor', { description: '检查当前接入、会话、麦克风和朗读状态，查看最近一次交互阶段。', annotations: readOnly },
  async (_, profile) => [text(await diagnoseDesktop(profile))]);
register('va_config_list', {
  description: '查看配置参数与示例。可只查指定的 section 或 operation，省略时返回全部。',
  annotations: readOnly,
  inputSchema: { section: z.string().max(100).optional(), operation: z.string().max(100).optional() },
}, async args => [text(configCatalog(args))]);
if (process.platform === 'win32') register('va_voice_recognition_status', {
  description: '检查智能体麦克风和豆包字幕共用的 Windows 语音识别配置，不开启采音。返回 ready、missing 和 setup 安装命令。ready=false 时提醒用户下载模型/安装依赖后再启用语音。识别配置通过 va_config_get/set 的 voice.recognition 读取和修改。',
  annotations: readOnly,
}, async (_, profile) => [text(await sendConfig(profile, 'run', 'voice-recognition-status'))]);
register('va_config_get', {
  description: '读取指定 VA 配置组。凭据字段只返回是否已配置。',
  annotations: readOnly,
  inputSchema: { section: z.string().max(100) },
}, async ({ section }, profile) => [text(await sendConfig(profile, 'get', section))]);
register('va_config_set', {
  description: '合并并立即应用一组 VA 设置。参数 patch 是 JSON 对象，字段见 va_config_list。',
  inputSchema: { section: z.string().max(100), patch: z.record(z.string(), z.unknown()) },
}, async ({ section, patch }, profile) => [text(await sendConfig(profile, 'set', section, patch))]);
register('va_config_run', {
  description: '执行 VA 配置操作，例如 group-assign 分配独立子会话、group-direct 下发发言任务、绑定会话、控制麦克风监听或系统音频字幕、试听音色、打开 3D 预览或查询系统权限。参数见 va_config_list。',
  inputSchema: { operation: z.string().max(100), parameters: z.record(z.string(), z.unknown()).optional() },
}, async ({ operation, parameters }, profile) => [text(await sendConfig(profile, 'run', operation, parameters))]);

for (const [target, { description, schema }] of groupOperations) {
  const input = schema instanceof z.ZodOptional ? schema.unwrap() : schema;
  const noArgs = input instanceof z.ZodUndefined;
  register('va_' + target.replaceAll('-', '_'), {
    description,
    inputSchema: noArgs ? {} : input.shape,
    ...(['profile-list', 'group-status'].includes(target) && { annotations: readOnly }),
  }, async (args, profile) => [text(await sendConfig(profile, 'run', target, noArgs ? undefined : args))]);
}

function sendConfig(profile, operation, target, value) {
  if (Buffer.byteLength(JSON.stringify(value ?? null)) > maxConfigBytes) throw new Error('配置 JSON 最多 512 KiB。');
  const parsed = parseConfigCommand({ operation, target, value });
  if (operation === 'run' && target === 'chat-bind-current') {
    return parsed.value?.provider === 'deepseekharness' ? bindCurrentDeepSeek(parsed.value, profile) : bindCurrentCodex(parsed.value, profile);
  }
  if (operation === 'run' && target === 'doctor') return diagnoseDesktop(profile);
  return request({ type: 'configuration', ...parsed }, profile);
}
register('va_senses', {
  description: '读取音乐检测、当前屏幕识别方式和观察状态。',
  annotations: readOnly,
}, async (_, profile) => [text(await request({ type: 'senses' }, profile))]);
register('va_observe', {
  description: '通过 VA 当前选中的接入观察主屏幕，返回活动概述和角色对白。需用户已开启屏幕观察。',
}, async (_, profile) => [text(await request({ type: 'observe' }, profile))]);
register('va_camera', {
  description: '仅当用户明确要求使用摄像头时拍一张照片。省略 question 时把 JPEG 返回给调用工具的 Agent；填写 question 时将照片和问题交给 VA 配置的视觉 Agent，返回文字答案。',
  inputSchema: {
    question: z.string().trim().min(1).max(cameraQuestionLimit).optional(),
    agent: z.enum(cameraAgents).optional().describe('仅用于照片问答，覆盖本次使用的 Agent'),
    model: z.string().trim().min(1).max(cameraModelLimit).optional().describe('仅用于照片问答，覆盖本次使用的模型'),
  },
}, async (args, profile) => {
  const { data, mime, ...result } = await request({ type: 'camera', ...args }, profile);
  return data ? [{ type: 'image', mimeType: mime, data }] : [text(result)];
});
register('va_actions', {
  description: '读取动作类别 categories、各动作的 category 和 supported，以及 supportedExpressions。包含用户自定义条目。VA 关闭时返回内置目录，启动后可检查模型兼容性。',
  annotations: readOnly,
  inputSchema: { includeConfigPath: z.boolean().optional() },
}, async (args, profile) => [text(await listActions(false, args.includeConfigPath, profile))]);
register('va_reload_actions', {
  description: '保存动作与表情配置后重新加载，返回当前模型的动作和表情。用返回的 supported 和 supportedExpressions 检查新条目。',
}, async (_, profile) => [text(await listActions(true, false, profile))]);
register('va_model_check', {
  description: '检测本机 3D 模型是否能渲染并列出骨骼、表情和内置动画。',
  annotations: readOnly,
  inputSchema: { path: z.string().min(1).max(4096).describe('本机模型的绝对路径') },
}, async (args, profile) => [text(await request({ type: 'model-check', path: args.path }, profile))]);
register('va_character', {
  description: '读取用户配置的人物 Prompt 和默认台词。生成自定义台词前调用此工具。',
  annotations: readOnly,
}, async (_, profile) => [text(await request({ type: 'character' }, profile))]);
register('va_prompt', {
  description: '生成包含当前显示名、人设和可用动作与表情的完整 Prompt。修改模型或重载动作后可重新读取。',
  annotations: readOnly,
  inputSchema: { style: z.enum(['text', 'voice']).optional().describe('text 用于本地文本 Agent，voice 用于语音或机器人频道') },
}, async (args, profile) => {
  const { prompt } = await request({ type: 'prompt', style: args.style }, profile);
  return [{ type: 'text', text: prompt }];
});
register('va_say', {
  description: '在后台朗读台词，并在桌面角色旁显示同一段文字。默认立即返回任务 ID。',
  inputSchema: {
    speech: z.string().trim().min(1).max(300),
    expression: presetId.optional().describe('va_actions 返回的 supportedExpressions 中的编号'),
    wait: z.boolean().optional().describe('true 表示等待朗读完成'),
  },
}, async (args, profile) => [text(await request({ type: 'perform', wait: false, ...args }, profile))]);
register('va_perform', {
  description: '在后台静默播放动作或表情，默认立即返回任务 ID。台词写进正常的最终回复。',
  inputSchema: {
    action: presetId.optional().describe('va_actions 返回的动作编号，例如 dance、kiss 或自定义动作'),
    expression: presetId.optional().describe('va_actions 返回的 supportedExpressions 中的编号'),
    wait: z.boolean().optional().describe('true 表示等待播放完成'),
  },
}, async (args, profile) => {
  if (!args.action && !args.expression) {
    throw new Error('请提供动作或表情。');
  }
  return [text(await request({ type: 'perform', wait: false, ...args }, profile))];
});
register('va_stop', { description: '停止当前动作和语音，返回待机。' },
  async (_, profile) => [text(await request({ type: 'stop' }, profile))]);
register('va_photo', {
  description: '拍下角色当前的 3D 画面，返回透明背景 PNG。取景范围仅包含角色画布。',
  annotations: readOnly,
}, async (_, profile) => {
  const { png } = await request({ type: 'photo' }, profile);
  return [{ type: 'image', mimeType: 'image/png', data: png }];
});
register('va_selfie', {
  description: '用指定动作和表情静默拍摄角色并返回透明 PNG。未指定动作时使用默认摆拍。角色隐藏或 VA 未启动时也能拍。成功时直接交付图片。',
  inputSchema: {
    action: presetId.optional().describe('va_actions 返回的可用动作编号，也可用自定义动作'),
    expression: presetId.optional().describe('va_actions 返回的 supportedExpressions 中的编号'),
  },
}, async (args, profile) => {
  const { png } = await takeSelfie(args, profile);
  return [{ type: 'image', mimeType: 'image/png', data: png }];
});

await server.connect(new StdioServerTransport());
