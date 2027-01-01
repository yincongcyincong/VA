import { matchWakeName } from './wake-name.js';
import { createSpeechEcho, speechWords } from './speech-echo.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export function createAgentVoice({
  binary, send, onState, launch = spawn, resumeDelay = 450, capture, interrupt, resolveAddress,
  interruptionTimeout = 8000, echoTail = 5000, peerSpeaking, hasPendingSpeech, stopGroup,
}) {
  let target;
  let wakeName;
  let wakeTimer;
  let wakeAddress;
  let followUp;
  function clearFollowUp() {
    followUp = undefined;
  }
  let resolving = Promise.resolve();
  let addressRevision = 0;
  function resetWake() {
    clearTimeout(wakeTimer);
    wakeTimer = undefined;
    wakeAddress = undefined;
  }
  let recognitionLanguage;
  let child;
  let continuous = false;
  let captureId = 0;
  let pcm;
  let captureRetryAt = 0;
  const canCapture = () => capture && Date.now() >= captureRetryAt;
  let fallbackNote = '';
  let sending;
  let playing = false;
  let peerPaused = false;
  let peerMonitor;
  const echo = createSpeechEcho(echoTail);
  let interrupted;
  let pendingInput;
  let retry;
  let recoveryDelay = 0;
  let view = { enabled: false, text: '', message: '', problem: '',
    ...(capture && { canInterrupt: false, interrupting: false }) };

  function update(change) {
    view = { ...view, ...change, enabled: Boolean(target),
      ...(capture && { canInterrupt: Boolean(pcm?.ready), interrupting: Boolean(interrupted) }) };
    if (peerPaused) view.message = '其他角色正在说话，已暂停监听。';
    if (wakeName || wakeTimer) {
      view.wakeName = wakeName;
      view.awaitingCommand = Boolean(wakeTimer);
    } else {
      delete view.wakeName;
      delete view.awaitingCommand;
    }
    onState(view);
    return view;
  }

  function release() {
    clearTimeout(retry);
    retry = undefined;
    const current = child;
    child = undefined;
    continuous = false;
    if (pcm) {
      const { id } = pcm;
      pcm = undefined;
      capture.stop(id);
    }
    if (current) {
      current.stdin.destroy();
      current.kill();
    }
  }

  function stop(problem = '') {
    target = undefined;
    sending?.abort();
    clearInterval(peerMonitor);
    peerMonitor = undefined;
    peerPaused = false;
    resetWake();
    clearFollowUp();
    wakeName = undefined;
    clearTimeout(interrupted);
    interrupted = undefined;
    pendingInput = undefined;
    release();
    return update({ text: '', message: '', problem });
  }

  function canListen() {
    return target && !child && !peerPaused && (canCapture() || (!playing && !sending));
  }

  function resume(delay = resumeDelay) {
    if (!canListen() || retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      listen();
    }, delay);
    retry.unref();
  }

  async function forward(text, address) {
    const recipient = target;
    const request = new AbortController();
    sending = request;
    if (!pcm?.ready) release();
    update({ text, message: '正在发送给本地 Agent…', problem: '' });
    if (!address?.management) {
      followUp = !wakeName && address?.named && address.shared ? { address, until: Date.now() + 120_000 } : undefined;
    }
    try {
      const result = await send(text, recipient, request.signal, address);
      if (result?.mode === 'group' || result?.mode === 'theater' || result?.stopped) clearFollowUp();
      if (!request.signal.aborted && target === recipient && !interrupted) update({ message: pcm?.ready
        ? listeningMessage() : '已发送。等待角色回复结束。' });
    } catch (error) {
      if (target !== recipient || request.signal.aborted) return;
      if (!address?.management) clearFollowUp();
      if (['AGENT_SESSION_CHANGED', 'AGENT_SESSION_ARCHIVED', 'INTEGRATION_MODE'].includes(error.code)) stop(error.message);
      else update({ message: pcm?.ready ? listeningMessage() : '正在恢复麦克风监听…', problem: error.message });
    } finally {
      sending = undefined;
      const next = pendingInput;
      pendingInput = undefined;
      if (next && next.target === target) void forward(next.text, next.address);
      else resume();
    }
  }

  function listeningMessage() {
    if (wakeTimer) return '已唤醒，请在 8 秒内说出指令。';
    if (wakeName) return '正在本机等待角色名唤醒。';
    return playing && pcm?.ready ? 'VA 正在说话，可以直接开口打断。' :
      pcm?.message || '正在监听麦克风，说完后会自动发送。';
  }

  function finishInterruption(change) {
    clearTimeout(interrupted);
    interrupted = undefined;
    update(change);
  }

  function discardSpeech() {
    interrupt?.();
    sending?.abort();
  }

  function startInterruption() {
    if (interrupted) return interrupted.refresh();
    interrupted = setTimeout(() => finishInterruption({ message: listeningMessage() }), interruptionTimeout);
    interrupted.unref();
    update({ message: '已停止上一轮朗读，正在听你说…', problem: '' });
    discardSpeech();
  }

  function checkPeer() {
    const paused = Boolean(target && peerSpeaking?.());
    if (paused !== peerPaused) {
      peerPaused = paused;
      if (paused) {
        resetWake();
        release();
        finishInterruption({ text: '' });
      } else {
        update({ message: playing && !canCapture() ? 'VA 正在说话，语音输入已暂停。' : '正在恢复麦克风监听…' });
        resume();
      }
    }
    return paused;
  }

  function transcript(event) {
    const final = event.type === 'user-input';
    if ((!final && event.type !== 'user-partial') || typeof event.text !== 'string') return;
    const text = event.text.trim().slice(0, 2000).toWellFormed();
    if (!text) return;
    if (pcm && !pcm.ready) return;
    if (checkPeer()) return;
    if (final) recoveryDelay = 0;
    const words = speechWords(text);
    const stopRequested = (final || words.length >= 2) && stopGroup?.(text);
    if ((pcm?.ready && !words) || echo.matches(words, stopRequested)) {
      if (final && !pcm && !continuous) { release(); resume(); }
      return;
    }
    if (stopRequested) {
      addressRevision++;
      resetWake();
      clearFollowUp();
      pendingInput = undefined;
      startInterruption();
      if (final) finishInterruption({ text: '', message: listeningMessage(), problem: '' });
      if (final && !pcm && !continuous) { release(); resume(); }
      return;
    }
    if (final && !words && resolveAddress) {
      if (!pcm && !continuous) { release(); resume(); }
      return;
    }
    if (final && resolveAddress) {
      const current = child;
      const revision = addressRevision;
      resolving = resolving.then(async () => {
        if (child !== current || revision !== addressRevision || checkPeer()) return;
        const prior = followUp?.until > Date.now() ? followUp.address : undefined;
        const result = await resolveAddress(text, target, wakeAddress, Boolean(wakeName), prior);
        if (child !== current || revision !== addressRevision || checkPeer()) return;
        acceptTranscript(text, final, words, result);
      }).catch(error => {
        if (child !== current || revision !== addressRevision) return;
        if (error.code === 'AGENT_SESSION_CHANGED') return stop(error.message);
        resetWake();
        clearFollowUp();
        update({ problem: error.message, text: '' });
        if (!pcm && !continuous) { release(); resume(); }
      });
      return;
    }
    acceptTranscript(text, final, words);
  }

  function acceptTranscript(text, final, words, route) {
    const address = route?.address;
    if (wakeName || route || wakeTimer) {
      const command = route ? route.text : wakeName ? matchWakeName(text, wakeName) : undefined;
      if (route?.ignore) {
        resetWake();
        clearFollowUp();
      }
      if (!words || (command === undefined && !wakeTimer)) {
        if (final && words && !sending && !playing && !interrupted) {
          update({ text: '', message: wakeName ? '句首未识别到角色名，未发送。正在等待唤醒。' : listeningMessage() });
        }
        if (final && !pcm && !continuous) { release(); resume(); }
        return;
      }
      if (command !== undefined) text = command;
      if (!text && final) {
        resetWake();
        clearFollowUp();
        wakeAddress = address;
        wakeTimer = setTimeout(() => {
          resetWake();
          update({ message: listeningMessage() });
        }, 8000);
        wakeTimer.unref();
        if (!pcm && !continuous) { release(); resume(); }
        if (!interrupted && (playing || sending || hasPendingSpeech?.())) discardSpeech();
        finishInterruption({ message: listeningMessage(), text: '', problem: '' });
        return;
      }
      if (final) resetWake();
    }
    if (!pcm) {
      if (final && !sending) {
        if (hasPendingSpeech?.()) discardSpeech();
        void forward(text, address);
      }
      return;
    }
    if (playing || interrupted || sending || hasPendingSpeech?.()) {
      if (!final && words.length < (/\p{Script=Han}/u.test(words) ? 2 : 3)) return;
      startInterruption();
      if (!final) return;
      if (sending) {
        pendingInput = { target, text, address };
        finishInterruption({ message: '已识别插话，等待上一条消息发送完成。' });
      } else {
        finishInterruption({});
        void forward(text, address);
      }
      return;
    }
    if (final && !sending) void forward(text, address);
  }

  function fallback(current) {
    if (child !== current || !pcm) return;
    captureRetryAt = Date.now() + 30_000;
    fallbackNote = '当前设备的回声消除不可用，朗读结束后恢复监听。';
    release();
    update({ message: fallbackNote });
    if (!playing && !sending) listen();
  }

  function recoverRecognition() {
    recoveryDelay = Math.min(30_000, Math.max(1, resumeDelay, recoveryDelay * 2));
    release();
    finishInterruption({ message: '正在恢复麦克风监听…', problem: '' });
    resume(recoveryDelay);
  }

  function listen() {
    if (!canListen() || checkPeer()) return;
    const useCapture = canCapture();
    let started = false;
    const current = launch(binary, [useCapture ? '--agent-pcm' : '--agent-microphone',
      ...(recognitionLanguage ? ['--language', recognitionLanguage] : [])],
      { stdio: ['pipe', 'pipe', 'ignore'] });
    child = current;
    if (useCapture) pcm = { id: ++captureId, ready: false };
    current.stdin.on('error', () => {});
    current.on('error', () => {
      if (child !== current) return;
      if (started) return recoverRecognition();
      if (pcm && !pcm.starting) fallback(current);
      else stop('无法启动本机语音输入组件。');
    });
    current.on('close', () => {
      if (child !== current) return;
      if (started) recoverRecognition();
      else stop('本机语音输入已结束，请重新开启。');
    });
    const lines = createInterface({ input: current.stdout, crlfDelay: Infinity });
    update({ message: '正在启动本机语音识别…' });
    lines.on('line', line => {
      if (child !== current || !target) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event?.type === 'error') {
        return (event.retryable ?? started) ? recoverRecognition() : stop(event.message);
      }
      if (event?.type === 'ready') started = true;
      if (event?.type === 'ready' && pcm && !pcm.starting) {
        const input = pcm;
        input.starting = true;
        input.message = event.message;
        void capture.start(input.id).then(ready => {
          if (pcm !== input) return;
          if (!ready) return fallback(current);
          input.ready = true;
          update({ message: listeningMessage() });
        }).catch(() => fallback(current));
        return;
      }
      if (event?.type === 'loading' || (event?.type === 'ready' && !pcm)) {
        if (event.type === 'ready') continuous = event.continuous === true;
        update({ message: event.type === 'ready' && wakeName ? listeningMessage() : event.type === 'ready' && fallbackNote ? `${event.message} ${fallbackNote}` : event.message });
      }
      if (event) transcript(event);
    });
  }

  return {
    state: () => view,
    start(session, { language, wakeName: name } = {}) {
      if (!target) {
        target = session;
        wakeName = name;
        recognitionLanguage = language;
        captureRetryAt = 0;
        fallbackNote = '';
        recoveryDelay = 0;
        update({ text: '', message: '等待麦克风就绪…', problem: '' });
        if (peerSpeaking) {
          peerMonitor = setInterval(checkPeer, 100);
          peerMonitor.unref();
        }
        listen();
      }
      return view;
    },
    stop, clearFollowUp,
    acceptAudio(id, buffer) {
      if (pcm?.id !== id || child.stdin.writableNeedDrain) return;
      child.stdin.write(buffer);
    },
    captureLost(id) {
      if (pcm?.id === id) fallback(child);
    },
    setPeerLine(text) {
      echo.update('peer', text);
    },
    setPlayback(value, text = '') {
      if (playing === value) return;
      playing = value;
      echo.update('self', playing ? text : undefined);
      if (!playing) {
        if (pcm?.ready && !interrupted) update({ message: listeningMessage() });
        resume();
        return;
      }
      if (target) {
        if (pcm) {
          if (pcm.ready) update({ message: listeningMessage() });
          return;
        }
        if (child) release();
        if (canCapture()) return resume();
        update({ message: 'VA 正在说话，语音输入已暂停。' });
      }
    },
  };
}
