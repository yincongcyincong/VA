const phases = {
  thinking: ['思考中', 'talk-thoughtful'],
  reading: ['查阅文件', 'idle-look'],
  editing: ['编写代码', 'idle-shift'],
  running: ['执行工具', 'nod'],
  testing: ['运行测试', 'idle-look'],
  waiting: ['等你确认', 'wave'],
  completed: ['任务完成', 'happy'],
  failed: ['执行出错', 'sad'],
  stopped: ['已中止', 'idle-shift'],
};

function toolPhase(tool) {
  const name = String(tool?.name ?? tool?.toolName ?? '').toLowerCase();
  if (/request_user_input|askuserquestion|ask_user|request_approval|exitplanmode/.test(name)) return 'waiting';
  if (/edit|write_file|^write$|apply_patch|replace_file/.test(name)) return 'editing';
  if (/read|search|grep|glob|list_files|^ls$/.test(name)) return 'reading';
  let input = tool?.input ?? tool?.arguments ?? tool?.args;
  if (typeof input === 'string' && input.startsWith('{')) {
    try { input = JSON.parse(input); } catch { return 'running'; }
  }
  const command = input?.cmd ?? input?.command ?? input;
  if (typeof command === 'string') {
    if (/\b(?:test|pytest|jest|vitest|ctest|mocha|unittest)\b|--test\b/.test(command)) return 'testing';
    if (/(?:^|[;&|]\s*)(?:cat|ls|head|tail|rg|grep|find|sed -n|git (?:show|status|diff|log))\b/.test(command)) return 'reading';
  }
  return 'running';
}

export function eventPhase(provider, event, userQuery) {
  if (event.isSidechain || event.isMeta || event.isCompactSummary) return;
  if (userQuery) return 'thinking';
  if (provider === 'codex') {
    const data = event.payload;
    if (event.type === 'response_item') {
      if (['function_call', 'custom_tool_call'].includes(data?.type)) return toolPhase(data);
      if (['function_call_output', 'custom_tool_call_output'].includes(data?.type)) return 'thinking';
      return;
    }
    if (event.type !== 'event_msg') return;
    switch (data?.type) {
      case 'task_started': case 'agent_reasoning': return 'thinking';
      case 'exec_approval_request': case 'apply_patch_approval_request': case 'request_user_input': return 'waiting';
      case 'exec_command_begin': return toolPhase({ input: data.command?.join?.(' ') });
      case 'patch_apply_begin': return 'editing';
      case 'task_complete': return data.error ? 'failed' : 'completed';
      case 'turn_aborted': return 'stopped';
      case 'error': return 'failed';
    }
    return;
  }
  const deep = provider === 'deepseekharness';
  const msg = deep ? event.data?.message : event.message;
  if (deep) {
    if (event.type === 'turn/start') return 'thinking';
    if (event.type === 'turn/end') {
      const reason = event.data?.reason?.kind;
      return reason === 'completed' ? 'completed' : /abort|cancel|interrupt/.test(reason) ? 'stopped' : 'failed';
    }
    if (event.type === 'tool/result') return 'thinking';
    if (event.type !== 'assistant/message') return;
  }
  if (msg?.role === 'toolResult' || (event.type === 'user' && Array.isArray(msg?.content) &&
      msg.content.some(p => p?.type === 'tool_result'))) return 'thinking';
  if (event.isApiErrorMessage || msg?.stopReason === 'error') return 'failed';
  if (msg?.role !== 'assistant' && event.type !== 'assistant') return;
  const tool = Array.isArray(msg?.content) && msg.content.find(p => ['tool_use', 'toolCall', 'tool-call'].includes(p?.type));
  if (tool) return toolPhase(tool);
  if (msg?.stopReason === 'aborted') return 'stopped';
  if (msg?.stop_reason === 'end_turn' || msg?.stopReason === 'stop') return 'completed';
  return 'thinking';
}

export function createActivities(render, { timeout = setTimeout, cancel = clearTimeout } = {}) {
  const entries = new Map();
  let current;
  function update() {
    const items = [...entries.values()].map(item => item.value);
    const next = items.findLast(item => item.phase === 'waiting') ?? items.at(-1);
    if (current?.scope === next?.scope && current?.phase === next?.phase) return;
    current = next;
    render(current);
  }
  function remove(scopes) {
    for (const scope of scopes) {
      cancel(entries.get(scope)?.timer);
      entries.delete(scope);
    }
    update();
  }
  return {
    current: () => current,
    remove,
    clear: () => remove(entries.keys()),
    accept(phase, { scope, provider, ref }) {
      if (!Object.hasOwn(phases, phase)) return;
      const [label, action] = phases[phase];
      const duration = phase === 'waiting' ? 600000 : ['failed', 'completed', 'stopped'].includes(phase) ? 8000 : 120000;
      cancel(entries.get(scope)?.timer);
      entries.delete(scope);
      const timer = timeout(() => remove([scope]), duration);
      timer.unref?.();
      entries.set(scope, { timer, value: { scope, provider, ref, phase, label, action } });
      update();
    },
  };
}
