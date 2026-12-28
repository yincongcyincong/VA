import { translate } from './i18n.js';
import { setText, t } from './ui-language.js';

const byId = id => document.getElementById(id);
const panel = byId('panel-models');
const list = byId('gallery-list');
const stage = byId('gallery-stage');
const status = byId('gallery-status');
const local = byId('gallery-local');
const importPack = byId('gallery-import');
const github = byId('gallery-github');
const empty = byId('gallery-empty');
const search = byId('gallery-search');
const noResults = byId('gallery-no-results');
const use = byId('gallery-use');
const call = window.va.modelLibrary;

let viewer;
let selected;
let busy = false;
let revision = 0;
let entries = [];

function errorText(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function syncButtons() {
  local.disabled = importPack.disabled = busy;
  use.disabled = busy || !selected;
  for (const button of list.querySelectorAll('[data-preview], [data-use]')) button.disabled = busy;
}

function clearPreview() {
  viewer?.dispose();
  viewer = selected = undefined;
  setText(byId('gallery-title'), '3D 预览');
  setText(byId('gallery-details'), '');
  byId('gallery-placeholder').hidden = false;
  byId('gallery-controls').hidden = true;
  syncButtons();
}

function button(text, click) {
  const element = document.createElement('button');
  element.type = 'button';
  setText(element, text);
  element.addEventListener('click', click);
  return element;
}

function searchName(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

function renderList() {
  const query = searchName(search.value);
  const models = entries.filter(model => query
    ? searchName(model.label).includes(query) || (model.builtIn && searchName(translate('en', model.label)).includes(query))
    : !model.searchOnly);
  empty.hidden = Boolean(query) || models.some(model => model.remote || !model.builtIn);
  noResults.hidden = !query || models.length > 0;
  list.replaceChildren();
  for (const model of models) {
    const item = document.createElement('li');
    const title = document.createElement('h3');
    const info = document.createElement('p');
    if (model.builtIn) setText(title, model.label);
    else title.textContent = model.label;
    const size = model.size < 1024 * 1024
      ? Math.ceil(model.size / 1024) + ' KB' : (model.size / 1024 / 1024).toFixed(1) + ' MB';
    const features = model.rigged ? '带骨骼' : '静态模型';
    setText(info, () => [model.format, size, t(features), model.isDefault && t('默认角色'),
      model.mouthSync && t('支持口型'), model.remote && t(model.downloaded ? '已下载' : '从 GitHub 下载')].filter(Boolean).join(' · '));
    const download = model.remote && !model.downloaded;
    const preview = button(download ? '下载并预览' : '预览', () => void showPreview(() => call('preview-pack', model.id),
      () => t(download ? '正在从 GitHub 下载 {0}…' : '正在加载 {0}…', model.builtIn ? t(model.label) : model.label)));
    preview.dataset.preview = '';
    const activate = button(download ? '下载并使用' : '设置', () => void useModel('use-pack', model.id, download));
    activate.className = 'primary';
    activate.dataset.use = model.id;
    const controls = document.createElement('div');
    controls.className = 'gallery-item-actions';
    controls.append(preview, activate);
    item.append(title, info, controls);
    list.append(item);
  }
  syncButtons();
}

async function refreshList() {
  entries = await call('list');
  renderList();
}

search.addEventListener('input', renderList);
github.addEventListener('click', () => void call('provider', 'github').catch(error => setText(status, errorText(error))));

async function showPreview(load, note, replace = false) {
  if (busy && !replace) return;
  const current = ++revision;
  busy = true;
  syncButtons();
  setText(status, note);
  try {
    const model = await load();
    if (current !== revision) return;
    if (!model) {
      setText(status, '');
      return;
    }
    clearPreview();
    setText(status, '正在检测 {0}…', model.name);
    const { loadAvatar } = await import('./avatar.js');
    if (current !== revision) return;
    const candidate = await loadAvatar(stage, model);
    if (current !== revision) {
      candidate.dispose();
      return;
    }
    try { candidate.mount(); }
    catch (error) {
      candidate.dispose();
      throw error;
    }
    viewer = candidate;
    selected = model;
    setText(byId('gallery-title'), () => model.name);
    setText(byId('gallery-details'), () => [model.format.toUpperCase(),
      candidate.media.animationCount && t('{0} 段动画', candidate.media.animationCount),
      candidate.media.mouthSync && t('支持口型')].filter(Boolean).join(' · '));
    byId('gallery-placeholder').hidden = true;
    byId('gallery-controls').hidden = false;
    setText(status, candidate.textureWarning ? '模型可显示，部分贴图或材质缺失。' : '模型检测通过。');
  } catch (error) {
    if (current === revision) setText(status, errorText(error) || '模型无法预览。');
  } finally {
    if (current === revision) {
      busy = false;
      if (!panel.hidden) await refreshList().catch(error => { setText(status, errorText(error)); });
      syncButtons();
    }
  }
}

window.va.onModelPreview(model => void showPreview(() => model, () => t('正在加载 {0}…', model.name), true));
local.addEventListener('click', () => void showPreview(() => call('preview-file'), '请选择一个模型文件。'));
importPack.addEventListener('click', async () => {
  if (busy) return;
  const current = revision;
  busy = true;
  syncButtons();
  setText(status, '请选择解压目录。选定后会逐个检测模型…');
  try {
    const result = await call('import-pack');
    if (result && current === revision) {
      clearPreview();
      await call('release');
    }
    if (!panel.hidden) await refreshList();
    if (current === revision) setText(status, result ? '已导入 {0} 款可预览模型。' : '', result?.count);
  } catch (error) {
    if (current === revision) setText(status, errorText(error));
  } finally {
    if (current === revision) {
      busy = false;
      syncButtons();
    }
  }
});
async function useModel(operation, value, download = false) {
  if (busy) return;
  const current = revision;
  busy = true;
  syncButtons();
  setText(status, download ? '正在从 GitHub 下载角色…' : '正在检测并更换桌面角色…');
  try {
    const model = await call(operation, value);
    if (current === revision) setText(status, '已设为桌面角色 · {0}', model.name);
  } catch (error) {
    if (current === revision) setText(status, errorText(error));
  } finally {
    if (current === revision) {
      busy = false;
      if (download && !panel.hidden) await refreshList().catch(error => setText(status, errorText(error)));
      syncButtons();
    }
  }
}
use.addEventListener('click', () => {
  if (selected) void useModel('use', selected.url);
});

function syncPanel() {
  if (panel.hidden) {
    revision++;
    busy = false;
    clearPreview();
    setText(status, '');
    void call('release').catch(() => {});
  } else {
    void refreshList().catch(error => { setText(status, errorText(error)); });
  }
}
new MutationObserver(syncPanel).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
if (!panel.hidden) syncPanel();
