import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { readCharacter, readSettings, restoreAvatarPosition, settingsWriter } from '../desktop/config.js';
import { bindModel, modelResource, restoreModelPath } from '../desktop/model-files.js';
import { createModelLibrary, modelPage } from '../desktop/model-library.js';
import { createRemoteModels } from '../desktop/remote-models.js';
import { translate } from '../desktop/i18n.js';
import { setText, t } from '../desktop/ui-language.js';

async function temporary(t) {
  const folder = await mkdtemp(join(tmpdir(), 'va-model-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test('model file validation checks headers and resolves only assets in the model directory', async t => {
  const folder = await temporary(t);
  const assets = join(folder, 'assets');
  await mkdir(assets);
  const good = join(assets, 'Gemini.glb');
  await writeFile(good, 'glTF fixture');
  const model = await bindModel(good);
  assert.equal(model.format, 'glb');
  assert.equal(model.name, 'Gemini.glb');
  assert.equal(basename(await modelResource(model, ['Gemini.glb'])), 'Gemini.glb');
  await writeFile(join(folder, 'outside.png'), 'a fixture');
  assert.equal(await modelResource(model, ['..', 'outside.png']), undefined);
  const bad = join(assets, 'invalid.glb');
  await writeFile(bad, 'invalid header');
  await assert.rejects(bindModel(bad), { code: 'MODEL_FORMAT' });
});

test('library imports previewable VRM and GLB models', async t => {
  const folder = await temporary(t);
  for (const id of ['04_Gemini_V2', '08_Claude_V2', '09_GPT_V2']) await mkdir(join(folder, id));
  await writeFile(join(folder, '04_Gemini_V2', 'model.vrm'), 'glTF rigged');
  await writeFile(join(folder, '08_Claude_V2', 'model.glb'), 'glTF preview');
  await writeFile(join(folder, '09_GPT_V2', 'model.glb'), 'unusable');
  const library = createModelLibrary(join(folder, 'library.json'), {});
  assert.deepEqual(await library.list(), []);
  const imported = await library.importPack(folder, async file => {
    const fixture = await readFile(file, 'utf8');
    return { checked: fixture.startsWith('glTF'), bones: fixture.endsWith('rigged') ? ['head'] : [] };
  });
  assert.equal(imported.count, 2);
  assert.deepEqual((await library.list()).map(model => [model.label, model.format, model.rigged]),
    [['Gemini', 'VRM', true], ['Claude', 'GLB', false]]);
  assert.equal((await library.preview('08_Claude_V2')).label, 'Claude');
  assert.equal(modelPage('https://www.aplaybox.com/details/model/abc123?ref=fixture'),
    'https://www.aplaybox.com/details/model/abc123');
  assert.throws(() => modelPage('http://example.invalid/details/model/abc123'), { code: 'MODEL_LINK' });
});

test('the GitHub catalog downloads on selection, verifies the VRM, and reuses it offline', async t => {
  const folder = await temporary(t);
  const contents = 'glTF fixture';
  const model = { id: '04_Gemini_V2', label: 'Gemini', file: 'models/角色.vrm',
    size: Buffer.byteLength(contents), sha256: createHash('sha256').update(contents).digest('hex') };
  let requested = 0;
  let corrupt = true;
  const remoteModels = createRemoteModels(join(folder, 'downloads'), { models: [model], request: async url => {
    assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/yincongcyincong\/VA-models\/[a-f0-9]{40}\/models\/[^/]+\.vrm$/u);
    requested++;
    return new Response(corrupt ? 'glTF invalid' : contents);
  } });
  const library = createModelLibrary(join(folder, 'library.json'), { remoteModels });
  assert.equal((await library.list())[0].downloaded, false);
  assert.equal(requested, 0);
  await assert.rejects(library.preview(model.id), { code: 'MODEL_DOWNLOAD' });
  assert.equal((await library.list())[0].downloaded, false);
  corrupt = false;
  const [first, second] = await Promise.all([library.preview(model.id), library.preview(model.id)]);
  assert.equal(first.path, second.path);
  assert.equal(requested, 2);
  assert.equal((await library.list())[0].downloaded, true);
  assert.equal(await readFile((await library.preview(model.id)).path, 'utf8'), contents);
  assert.equal((await library.identify(first.path)).id, model.id);
  assert.equal(requested, 2);
  await assert.rejects(library.preview('gemini-default'), { code: 'MODEL_LIBRARY' });
  await mkdir(join(folder, model.id));
  const local = join(folder, model.id, 'model.glb');
  await writeFile(local, 'imported static Gemini');
  await library.importPack(folder, async () => ({ checked: true }));
  assert.equal((await library.preview(model.id)).path, await realpath(local));
});

test('saved selections of the retired built-in Gemini use the default model', async t => {
  const folder = await temporary(t);
  const settings = join(folder, 'settings.json');
  const save = settingsWriter(settings);
  const retired = join('assets', 'models', 'Gemini 娘.glb');
  for (const modelPath of [join(folder, retired), join(folder, 'old-install', 'app.asar', retired)]) {
    await save({ modelPath });
    assert.equal(restoreModelPath((await readSettings(settings)).modelPath, folder), null);
  }
  for (const modelPath of [join(folder, 'custom', 'Gemini 娘.glb'), join(folder, 'ai-girls', '04_Gemini_V2', 'model.vrm')]) {
    assert.equal(restoreModelPath(modelPath, folder), modelPath);
  }
});

test('3D model gallery searches built-in and imported names', async () => {
  const handlers = new Map();
  const elements = new Map();
  class Element {
    children = [];
    dataset = {};
    value = '';
    addEventListener(event, fn) { if (this.id) handlers.set(this.id + ':' + event, fn); }
    append(...children) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    querySelectorAll() { return []; }
  }
  const document = {
    createElement: () => new Element(),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, Object.assign(new Element(), { id }));
      return elements.get(id);
    },
  };
  const models = [
    { label: '杜兵警员', searchOnly: true, size: 20 },
    { label: '银月', searchOnly: true, builtIn: true, remote: true, size: 20 },
    { label: 'Gemini', builtIn: true, size: 20 },
    { label: 'Claude', size: 20 },
    { label: 'VA 封面角色', builtIn: true, size: 20 },
  ];
  const source = await readFile(new URL('../desktop/model-gallery.js', import.meta.url), 'utf8');
  const normalized = process.platform === 'win32' ? source.replaceAll('\r\n', '\n') : source;
  runInNewContext(normalized.replace(/^import .+;\n/gm, ''), {
    document, translate, setText, t, MutationObserver: class { observe() {} },
    window: { va: { modelLibrary: async () => models, onModelPreview: () => {} } },
  });
  await setImmediate();
  const input = elements.get('gallery-search');
  const filter = query => {
    input.value = query;
    handlers.get('gallery-search:input')();
    return elements.get('gallery-list').children.map(item => item.children[0].textContent);
  };
  assert.deepEqual(filter(' ＧＥＭＩＮＩ '), ['Gemini']);
  assert.deepEqual(filter('杜兵'), ['杜兵警员']);
  assert.deepEqual(filter('银月'), ['银月']);
  assert.deepEqual(filter('clau'), ['Claude']);
  assert.deepEqual(filter('cover avatar'), ['VA 封面角色']);
  assert.deepEqual(filter('无此模型'), []);
  assert.equal(elements.get('gallery-no-results').hidden, false);
  assert.deepEqual(filter(''), ['Gemini', 'Claude', 'VA 封面角色']);
});

test('settings normalize old intervals and legacy character names', async t => {
  const folder = await temporary(t);
  const settings = join(folder, 'settings.json');
  assert.equal((await readSettings(settings)).screenWatch, false);
  const save = settingsWriter(settings);
  await Promise.all([save({ screenInterval: 27 }), save({ screenInterval: 61, screenWatch: true })]);
  assert.equal((await readSettings(settings)).screenInterval, 60);
  assert.equal((await readSettings(settings)).screenWatch, true);
  const character = join(folder, 'character.json');
  const defaults = { name: 'Gemini', prompt: '我是{{name}}', dialogue: { wave: ['你好，我是{{name}}'] } };
  await writeFile(character, JSON.stringify({
    name: 'Gemini 娘', prompt: '我是Gemini 娘', dialogue: { wave: '你好，我是Gemini 娘' },
  }));
  assert.deepEqual(await readCharacter(character, defaults),
    { name: 'Gemini', prompt: '我是Gemini', dialogue: { wave: ['你好，我是Gemini'] } });
});

test('an avatar can retain negative desktop coordinates and recover from an unavailable display', async t => {
  const settings = join(await temporary(t), 'settings.json');
  const position = { x: -35, y: 672 };
  const size = { width: 140, height: 200 };
  const primary = { x: 0, y: 30, width: 1440, height: 870 };
  await settingsWriter(settings)({ windowPosition: position });
  const saved = (await readSettings(settings)).windowPosition;
  assert.deepEqual(saved, position);
  assert.deepEqual(restoreAvatarPosition(saved, size, primary), position);
  assert.deepEqual(restoreAvatarPosition({ x: -800, y: 1920 }, size, primary), { x: 0, y: 700 });
  await writeFile(settings, JSON.stringify({ windowPosition: { x: '-35', y: 672 } }));
  assert.equal((await readSettings(settings)).windowPosition, undefined);
});

test('the bundled cover is a rigged VRM', async () => {
  const coverModel = new URL('../assets/models/VA Cover.vrm', import.meta.url);
  const bytes = await readFile(coverModel);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
  const vrm = json.extensions.VRMC_vrm;
  assert.equal(vrm.specVersion, '1.0');
  const bones = vrm.humanoid.humanBones;
  const joints = new Set(json.skins[0].joints);
  for (const bone of ['head', 'hips', 'leftHand', 'rightHand']) {
    assert.ok(joints.has(bones[bone]?.node), bone);
  }
  for (const side of ['left', 'right']) {
    for (const digit of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
      const segments = digit === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
      let parent = bones[side + 'Hand'].node;
      for (const segment of segments) {
        const name = side + digit + segment;
        const node = bones[name]?.node;
        assert.ok(joints.has(node), name);
        assert.ok(json.nodes[parent].children.includes(node), name);
        parent = node;
      }
    }
  }
  assert.ok(vrm.expressions.preset.aa.morphTargetBinds.length);
  for (const [name, expression] of Object.entries(vrm.expressions.preset)) {
    for (const { node, index } of expression.morphTargetBinds ?? []) {
      const mesh = json.meshes[json.nodes[node]?.mesh];
      assert.ok(mesh?.primitives.some(primitive => primitive.targets?.[index]), name);
    }
  }
  assert.equal(vrm.meta.name, 'VA 封面角色');
  const surfaceNodes = json.scenes[json.scene ?? 0].nodes
    .filter(index => Number.isInteger(json.nodes[index].mesh));
  assert.deepEqual(surfaceNodes.map(index => json.nodes[index].name), ['Body 1', 'Head']);

  const binaryStart = 28 + bytes.readUInt32LE(12);
  const attributeOffset = index => {
    const accessor = json.accessors[index];
    return binaryStart + (json.bufferViews[accessor.bufferView].byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  };
  for (const index of surfaceNodes) {
    const node = json.nodes[index];
    assert.equal(node.skin, 0, node.name);
    const [primitive] = json.meshes[node.mesh].primitives;
    const { POSITION, TEXCOORD_0, JOINTS_0, WEIGHTS_0 } = primitive.attributes;
    const count = json.accessors[POSITION].count;
    assert.equal(json.accessors[TEXCOORD_0].count, count, node.name);
    assert.equal(json.accessors[JOINTS_0].count, count, node.name);
    assert.equal(json.accessors[WEIGHTS_0].count, count, node.name);
    assert.equal(json.accessors[JOINTS_0].componentType, 5123, node.name);
    assert.equal(json.accessors[WEIGHTS_0].componentType, 5126, node.name);

    const texture = json.materials[primitive.material].pbrMetallicRoughness.baseColorTexture.index;
    assert.ok(json.images[json.textures[texture].source], node.name);
    const weightStart = attributeOffset(WEIGHTS_0);
    const jointStart = attributeOffset(JOINTS_0);
    const used = new Set();
    for (let vertex = 0; vertex < count; vertex++) {
      let total = 0;
      for (let slot = 0; slot < 4; slot++) {
        const offset = vertex * 4 + slot;
        const weight = bytes.readFloatLE(weightStart + offset * 4);
        if (weight > 0) used.add(json.skins[0].joints[bytes.readUInt16LE(jointStart + offset * 2)]);
        total += weight;
      }
      assert.ok(Math.abs(total - 1) < 1e-5, node.name);
    }
    const expectedBones = node.name === 'Head'
      ? ['neck', 'head']
      : ['hips', 'chest', 'leftUpperArm', 'rightUpperArm', 'leftLowerLeg', 'rightLowerLeg'];
    for (const name of expectedBones) assert.ok(used.has(bones[name].node), name);
  }
  const head = surfaceNodes[1];
  for (const preset of ['blink', 'happy', 'aa', 'ih', 'ou', 'ee', 'oh']) {
    const binding = vrm.expressions.preset[preset].morphTargetBinds.find(({ node }) => node === head);
    assert.ok(binding, preset);
    const target = json.meshes[json.nodes[head].mesh].primitives[0].targets[binding.index];
    const accessor = json.accessors[target.POSITION];
    assert.ok(accessor.max.some((value, axis) => value > accessor.min[axis]), preset);
  }
});

test('default gallery lists only the cover and ten standard AI girls while retaining explicit selections', async t => {
  const folder = await temporary(t);
  const coverModel = join(folder, 'cover.vrm');
  await writeFile(coverModel, 'glTF cover');
  const legacy = join(folder, '星穹铁道-阿哈2.pmx');
  await writeFile(legacy, 'PMX fixture');
  const remoteModels = createRemoteModels(join(folder, 'downloads'), { request: () => assert.fail('unexpected download') });
  const library = createModelLibrary(join(folder, 'library.json'), { coverModel, remoteModels });
  const expected = ['VA 封面角色', 'DeepSeek', 'Claude', 'GPT', 'Gemini', 'GLM', 'Grok', 'Qwen', 'Kimi', 'MiniMax', '豆包'];
  assert.deepEqual((await library.list()).map(model => model.label), expected);
  for (const id of ['01_杜兵警员_V1', '02_Claude_V3', '08_Claude_V2']) {
    await mkdir(join(folder, id));
    await writeFile(join(folder, id, 'model.vrm'), 'glTF fixture');
  }
  await library.importPack(folder, async () => ({ checked: true }));
  const defaults = await library.list();
  assert.deepEqual(defaults.map(model => model.label), expected);
  assert.equal(defaults.find(model => model.label === 'Claude').remote, undefined);
  assert.equal(defaults.find(model => model.label === 'Claude').id, '02_Claude_V3');
  assert.ok(defaults[0].isDefault);
  const search = await library.list({ includeSearchOnly: true });
  assert.deepEqual(search.filter(model => !model.searchOnly), defaults);
  assert.ok(search.every(model => !('path' in model)));
  assert.ok(search.find(model => model.label === '杜兵警员').searchOnly);
  assert.ok(search.find(model => model.id === 'paul').searchOnly);
  assert.equal((await library.preview('01_杜兵警员_V1')).label, '杜兵警员');
  assert.equal((await library.identify(legacy)).id, 'aha-default');
});
