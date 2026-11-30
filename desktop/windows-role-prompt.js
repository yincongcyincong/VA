// Migrate only VA's old generated CLI instructions. Preserve user prose.
export function upgradeWindowsRolePrompt(prompt) {
  if (typeof prompt !== 'string' || !prompt.includes('用 CLI 操作桌面角色') || !prompt.includes('{{actionCommands}}')) return prompt;
  let next = prompt.replace(/^- 每个动作都可以用 `--say` 配上你为当前对话写的台词，同时播放动作、语音和字幕。[^\r\n]*省略 `--say` 时使用配置的默认台词。[^\r\n]*$/gmu,
    '- 动作静默播放。用 `va say "你好呀！"` 单独朗读，动作和朗读可以同时进行。');
  next = next.replaceAll('va selfie --out /tmp/va-selfie.png', 'va selfie --out ./va-selfie.png');
  if (!next.includes('va camera')) next = next.replace('{{actionCommands}}',
    '用户明确要求使用实体摄像头时，用 `va camera --out ./va-camera.jpg` 拍照，或用 `va camera --ask "照片里有什么？" --agent codex` 发起照片问答。\n\n{{actionCommands}}');
  return next;
}
