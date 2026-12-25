import { execFile } from 'node:child_process';

const meetingApps = [
  /^us\.zoom\./i, /^com\.microsoft\.teams/i, /^com\.tencent\.meeting$/i, /^com\.electron\.lark$/i, /^com\.bytedance\.lark/i,
  /^com\.webex\./i, /^com\.cisco\.webex/i, /^Cisco-Systems\.Spark$/i, /^com\.larksuite\./i, /^com\.google\.meet/i, /^com\.alibaba\.DingTalkMac$/i,
  /^(?:zoom|ms-teams|teams|wemeet(?:app)?|feishu|lark|dingtalk|webex|ciscocollabhost)$/i,
];
const workApps = [
  /^com\.microsoft\.VSCode/i, /^com\.todesktop\.230313mzl4w4u92$/i, /^com\.exafunction\.windsurf$/i, /^dev\.zed\./i,
  /^com\.jetbrains\./i, /^com\.google\.android\.studio$/i, /^com\.apple\.dt\.Xcode$/i, /^com\.sublimetext\./i,
  /^com\.apple\.Terminal$/i, /^com\.googlecode\.iterm2$/i, /^dev\.warp\./i, /^com\.mitchellh\.ghostty$/i,
  /^net\.kovidgoyal\.kitty$/i, /^io\.alacritty$/i, /^com\.github\.wez\.wezterm$/i, /^com\.openai\.codex$/i,
  /^com\.anthropic\.claude/i,
  /^(?:code|code - insiders|cursor|windsurf|zed|idea64|pycharm64|webstorm64|goland64|clion64|rider64|studio64|devenv|sublime_text|windowsterminal|wt|powershell|pwsh|cmd|wezterm-gui|alacritty|codex|claude)$/i,
];

export const isMeetingApp = id => meetingApps.some(pattern => pattern.test(id ?? ''));
export const isWorkApp = id => workApps.some(pattern => pattern.test(id ?? ''));

export function classifyPresence({ microphoneInUse = false, microphoneExact = false, frontApp = '' } = {},
  { idleSeconds = Infinity, ownMicrophone = false, activeSeconds = 60 } = {}) {
  const meeting = (microphoneInUse && (microphoneExact || !ownMicrophone)) || isMeetingApp(frontApp);
  const active = idleSeconds < activeSeconds;
  return { meeting, focused: active && (frontApp ? isWorkApp(frontApp) : true) };
}

export function createPresence({ helper, args = [], idleSeconds, ownMicrophone, run = execFile, ttl = 2000, timeout = 1500 }) {
  let cached;
  let pending;

  function probe() {
    if (!helper) return Promise.resolve({});
    return new Promise(resolve => {
      run(helper, args, { timeout, windowsHide: true }, (error, stdout) => {
        if (error) return resolve({ failed: true });
        try { resolve(JSON.parse(String(stdout).trim().split('\n').at(-1)) ?? {}); }
        catch { resolve({ failed: true }); }
      });
    });
  }

  async function sample() {
    if (cached && Date.now() - cached.at < ttl) return cached.value;
    pending ??= probe().then(value => {
      cached = { at: Date.now(), value };
      pending = undefined;
      return value;
    });
    return pending;
  }

  return {
    async check() {
      const value = await sample();
      return { ...classifyPresence(value, { idleSeconds: idleSeconds(), ownMicrophone: ownMicrophone() }), frontApp: value.frontApp ?? '' };
    },
  };
}
