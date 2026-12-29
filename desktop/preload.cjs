const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('va', {
  speech: async (id, text, onPcm) => {
    if (!onPcm) return ipcRenderer.invoke('va:speech', id, text);
    let received = 0;
    let expected;
    let finish;
    let timer;
    const receive = (_event, job, pcm, rate) => {
      if (job !== id) return;
      onPcm(pcm, rate);
      received += pcm.byteLength;
      if (finish && received >= expected) finish();
    };
    ipcRenderer.on('va:speech-pcm', receive);
    try {
      const response = await ipcRenderer.invoke('va:speech', id, text, true);
      if (!response.streamed) return response;
      expected = response.pcmBytes;
      if (received < expected) {
        await new Promise((resolve, reject) => {
          finish = resolve;
          timer = setTimeout(() => reject(new Error('等待语音数据超时。')), 5000);
        });
      }
      if (received !== expected) throw new Error('语音数据长度不一致。');
      return response;
    } finally {
      clearTimeout(timer);
      ipcRenderer.removeListener('va:speech-pcm', receive);
    }
  },
  replyPlaying: id => ipcRenderer.send('va:reply-playing', id),
  initialView: () => ipcRenderer.invoke('va:initial-view'),
  initialModel: () => ipcRenderer.invoke('va:initial-model'),
  report: state => ipcRenderer.send('va:ready', state),
  openSettings: () => ipcRenderer.send('va:open-settings'),
  stopSpeaking: () => ipcRenderer.send('va:stop-speaking'),
  quit: () => ipcRenderer.send('va:quit'),
  localChat: (operation, value) => ipcRenderer.invoke('va:local-chat', operation, value),
  onChatRefresh: callback => ipcRenderer.on('va:chat-refresh', () => callback()),
  onInteractionStatus: callback => ipcRenderer.on('va:interaction-status', (_event, status) => callback(status)),
  onAgentVoice: callback => ipcRenderer.on('va:agent-voice', (_event, state) => callback(state)),
  agentAudio: (id, bytes) => ipcRenderer.send('va:agent-audio', id, bytes),
  agentAudioLost: id => ipcRenderer.send('va:agent-audio-lost', id),
  onAgentAudioStop: callback => ipcRenderer.on('va:agent-audio-stop', (_event, id) => callback(id)),
  onDoubaoOutput: callback => ipcRenderer.on('va:doubao-output', (_event, output) => callback(output)),
  onDoubaoCaptions: callback => ipcRenderer.on('va:doubao-captions', (_event, state) => callback(state)),
  systemCaptions: change => ipcRenderer.invoke('va:system-captions', change),
  onSystemCaptions: callback => ipcRenderer.on('va:system-captions', (_event, state) => callback(state)),
  previewScale: value => ipcRenderer.send('va:preview-scale', value),
  onControlsVisibility: callback => ipcRenderer.on('va:controls-visible', (_event, visible) => callback(visible)),
  pet: () => ipcRenderer.send('va:pet'),
  bubble: (text, page) => ipcRenderer.send('va:bubble', text, page),
  bubblePainted: revision => ipcRenderer.send('va:bubble-painted', revision),
  onBubble: callback => ipcRenderer.on('va:bubble-content', (_event, data) => callback(data)),
  settings: change => ipcRenderer.invoke('va:settings', change),
  language: () => ipcRenderer.invoke('va:language'),
  onLanguage: callback => ipcRenderer.on('va:language-changed', (_event, language) => callback(language)),
  initialSettingsSection: () => ipcRenderer.invoke('va:settings-section'),
  onSettingsSection: callback => ipcRenderer.on('va:settings-section', (_event, section) => callback(section)),
  rememberSettingsView: (section, scroll) => ipcRenderer.send('va:settings-view', section, scroll),
  chooseModel: checkOnly => ipcRenderer.invoke('va:choose-model', checkOnly),
  modelLibrary: (operation, value) => ipcRenderer.invoke('va:model-library', operation, value),
  onModelPreview: callback => ipcRenderer.on('va:model-preview', (_event, model) => callback(model)),
  performance: (operation, value) => ipcRenderer.invoke('va:performance', operation, value),
  characterName: () => ipcRenderer.invoke('va:character-name'),
  onActivity: callback => ipcRenderer.on('va:activity', (_event, activity) => callback(activity)),
  openActivity: () => ipcRenderer.send('va:open-activity'),
  onCharacterName: callback => ipcRenderer.on('va:character-name-changed', (_event, name) => callback(name)),
  nameplateBounds: bounds => ipcRenderer.send('va:nameplate-bounds', bounds),
  nameCharacter: name => ipcRenderer.invoke('va:character-name', name),
  saveRolePrompt: prompt => ipcRenderer.invoke('va:role-prompt', prompt),
  openCapturePrivacy: () => ipcRenderer.invoke('va:open-capture-privacy'),
  group: (operation, value) => ipcRenderer.invoke('va:group', operation, value),
  onGroupChanged: callback => ipcRenderer.on('va:group-changed', () => callback()),
  profile: (operation, value) => ipcRenderer.invoke('va:profile', operation, value),
  voiceConfig: change => ipcRenderer.invoke('va:voice-config', change),
  modelVoiceConfig: value => ipcRenderer.invoke('va:model-voice-config', value),
  recognitionStatus: () => ipcRenderer.invoke('va:recognition-status'),
  ...(process.platform === 'win32' ? { musicDetectionStatus: () => ipcRenderer.invoke('va:music-detection-status') } : {}),
  chooseVoiceReference: () => ipcRenderer.invoke('va:choose-voice-reference'),
  cachedSystemVoices: () => ipcRenderer.invoke('va:system-voices', true),
  systemVoices: () => ipcRenderer.invoke('va:system-voices'),
  onVoiceChanged: callback => ipcRenderer.on('va:voice-changed', (_event, voice) => callback(voice)),
  openVoiceConfig: () => ipcRenderer.invoke('va:open-voice-config'),
  previewVoice: (scope, reference) => ipcRenderer.invoke('va:voice-preview', scope, reference),
  onSettings: callback => ipcRenderer.on('va:settings-changed', (_event, settings) => callback(settings)),
  onSenses: callback => ipcRenderer.on('va:senses-state', (_event, state) => callback(state)),
  onCommand(callback) {
    ipcRenderer.on('va:request', async (_event, id, command) => {
      try {
        const data = await callback(command);
        ipcRenderer.send('va:response', id, { ok: true, data });
      } catch (error) {
        ipcRenderer.send('va:response', id, { ok: false, message: error.message });
      }
    });
  },
});
