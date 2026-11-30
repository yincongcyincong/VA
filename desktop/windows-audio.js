import { release } from 'node:os';
import { ControlError } from '../lib/control.js';

export function windowsAudioCapabilities(version = release()) {
  const build = Number(version.split('.')[2]);
  const processLoopback = Number.isFinite(build) && build >= 20438;
  return { processLoopback, defaultSource: processLoopback ? 'doubao' : 'system',
    ...(!processLoopback && { detail: '当前 Windows 不支持豆包独立采音；需 Windows 11 或更新系统。可明确选择默认扬声器混音。' }) };
}

export function windowsAudioSource(source, capabilities = windowsAudioCapabilities()) {
  const value = source ?? capabilities.defaultSource;
  if (!['doubao', 'system'].includes(value)) throw new ControlError('INVALID_REQUEST', '请选择豆包或默认扬声器音频。');
  if (value === 'doubao' && !capabilities.processLoopback) throw new ControlError('AUDIO_PROCESS_UNSUPPORTED', capabilities.detail);
  return value;
}
