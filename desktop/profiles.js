import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ControlError, profileId, request } from '../lib/control.js';
import { startDesktop } from '../lib/start.js';

export function profileDirectory(base, id) {
  const key = profileId(id);
  return key === 'default' ? base : join(base, 'profiles', 'role-' + key);
}

export function initialPosition(area, bounds, occupied) {
  const left = area.x;
  const right = Math.max(left, area.x + area.width - bounds.width);
  const xs = [bounds.x, left, right];
  const dx = Math.max(1, Math.round(bounds.width * 0.78));
  for (let x = right - 20; x >= left; x -= dx) xs.push(x);
  function clearance(x) {
    return Math.min(dx, ...occupied.map(other =>
      Math.hypot(x + bounds.width / 2 - other.x - other.width / 2, bounds.y - other.y)));
  }
  const x = xs.filter(x => x >= left && x <= right).sort((a, b) => clearance(b) - clearance(a))[0];
  return { x, y: bounds.y };
}

export function createProfiles({ base, desktopRoot, current, send = request, start = startDesktop }) {
  const opening = new Map();
  async function list(team = false, voice = false) {
    const dirs = await readdir(join(base, 'profiles'), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const ids = ['default'];
    for (const dir of dirs) {
      if (!dir.isDirectory() || !dir.name.startsWith('role-')) continue;
      const id = dir.name.slice(5);
      try { if (profileId(id) === id && id !== 'default') ids.push(id); } catch { continue; }
    }
    const profiles = await Promise.all(ids.sort().map(async id => {
      const status = await send({ type: 'status', ...(team && { team }), ...(voice && { voice }) }, id).catch(error => {
        if (error.code !== 'NOT_RUNNING') throw error;
      });
      return { id, ...(team && { team: status?.team }), ...(voice && { voice: status?.voice }), running: Boolean(status), name: status?.character, activity: status?.agentActivity,
        bounds: status?.visible ? status.avatarBounds : undefined };
    }));
    return { current, profiles };
  }

  async function manage(operation, value, options) {
    if (operation === 'profile-list') return list();
    if (operation === 'team-list') return list(true);
    if (operation === 'voice-list') return list(false, true);
    const id = profileId(value?.id ?? '');
    if (id === current) throw new ControlError('INVALID_PROFILE', '请使用另一角色编号。');
    if (operation === 'profile-close') return send({ type: 'quit' }, id);
    if (operation !== 'profile-open') throw new ControlError('INVALID_PROFILE', '无效的角色操作。');
    if (!opening.has(id)) {
      const task = start({ ...options, profile: id, desktopRoot }).then(async () => {
        await send({ type: 'settings' }, id);
        return { id, running: true };
      }).finally(() => opening.delete(id));
      opening.set(id, task);
    }
    return opening.get(id);
  }
  return manage;
}

export function profilePrompt(prompt, profile, language = 'zh-CN') {
  if (profile === 'default') return prompt;
  return prompt.replace(/(^|[\s`])(\.\/bin\/va\.js|va)(?=\s+[a-z])/gm, (_, prefix, cli) =>
    prefix + cli + ' --profile ' + profile) +
    (language === 'en' ? '\nUse only va --profile ' + profile + ' <command> for this avatar.'
      : '\n控制此角色时，所有命令都使用 va --profile ' + profile + ' <命令>。');
}
