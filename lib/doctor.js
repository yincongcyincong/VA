import { request } from './control.js';

export async function diagnoseDesktop(profile) {
  try {
    return await request({ type: 'doctor' }, profile);
  } catch (error) {
    if (error.code === 'UNKNOWN_COMMAND') return { ready: false, platform: process.platform, checks: [
      { id: 'desktop', status: 'error', code: 'VA_UPDATE_REQUIRED', message: '当前运行的 VA 版本没有连接诊断。请启动新版应用。' },
    ], lastInteraction: null };
    if (error.code !== 'NOT_RUNNING') throw error;
    return { ready: false, platform: process.platform, checks: [
      { id: 'desktop', status: 'error', code: 'NOT_RUNNING', message: 'VA 未运行。请执行 va start 启动桌面角色。' },
    ], lastInteraction: null };
  }
}
