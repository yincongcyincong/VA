import { execFile, spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ControlError } from '../lib/control.js';

export function windowsMusicConfig(value = {}, { python = '', directory = '' } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.entries(value).some(([key, path]) =>
    !['python', 'modelDirectory'].includes(key) || typeof path !== 'string')) {
    throw new ControlError('VOICE_CONFIG', '音乐检测 Python 或模型路径无效。');
  }
  const config = { python: value?.python || python, modelDirectory: value?.modelDirectory || join(directory, 'build', 'audio-tagging') };
  for (const field of Object.values(config)) if (typeof field !== 'string' || field.length > 4096 || field.includes('\0')) {
    throw new ControlError('VOICE_CONFIG', '音乐检测 Python 或模型路径无效。');
  }
  return Object.fromEntries(Object.entries(config).map(([key, path]) => [key, path.trim()]));
}

export async function windowsMusicStatus(config, { script, binary, run = execFile } = {}) {
  const quote = text => "'" + text.replaceAll("'", "''") + "'";
  const setup = { command: 'powershell -File scripts/setup-windows-music.ps1 -Python ' + quote(config.python || 'C:\\path\\to\\python.exe') +
    ' -Destination ' + quote(config.modelDirectory),
    modelUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/audio-tagging-models/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15.tar.bz2' };
  const missing = [];
  for (const [component, path] of [['python', config.python], ['worker', script], ['helper', binary],
    ...['model.int8.onnx', 'class_labels_indices.csv'].map(file => [file, join(config.modelDirectory, file)])]) {
    if (!path || !(await stat(path).catch(() => undefined))?.size) missing.push({ component, path: path ?? '' });
  }
  if (missing.length) return { ready: false, missing, setup, message: '音乐检测尚未就绪，请先安装模型：' + missing.map(item => item.component).join('、') };
  const probe = await new Promise(resolve => run(config.python, ['-I', '-u', '-X', 'utf8', script, config.modelDirectory, '--check'],
    { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      let result;
      try { result = JSON.parse(stdout.trim().split(/\r?\n/u).at(-1)); } catch {}
      resolve(!error && result?.ok === true);
    }));
  return { ready: probe, missing: probe ? [] : [{ component: 'runtime', path: config.python }], setup,
    message: probe ? '音乐检测模型已就绪。开启后在本机分析系统播放声音，不保存录音。' : '音乐模型或 Python 依赖无法加载，请按安装命令修复。' };
}

export function launchWindowsMusic(config, { script, binary, launch = spawn } = {}) {
  return launch(config.python, ['-I', '-u', '-X', 'utf8', script, config.modelDirectory, '--capture', binary, '--system-output'],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
}
