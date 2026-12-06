import presets from '../config/action-presets.json' with { type: 'json' };
import profileFiles from '../config/model-actions/index.json' with { type: 'json' };

const profiles = await Promise.all(profileFiles.map(async file => {
  const { default: profile } = await import(`../config/model-actions/${file}.json`, { with: { type: 'json' } });
  return profile;
}));

export const modelActionOverrides = new Map();
const modelNames = new Set();
for (const { model, actions, windowsAliases = [], applySharedToImports = false } of profiles) {
  const windowsNames = [model, ...windowsAliases];
  for (const name of windowsNames) {
    if (modelNames.has(name)) throw new Error(`Duplicate model action profile: ${name}`);
    modelNames.add(name);
  }
  for (const [id, { shared, windows, windowsStride }] of Object.entries(actions)) {
    if (!Object.hasOwn(presets.actions, id)) throw new Error(`Unknown action ${id} in the ${model} profile`);
    if (!modelActionOverrides.has(id)) {
      modelActionOverrides.set(id, { shared: {}, windows: {}, windowsStrides: {} });
    }
    const overrides = modelActionOverrides.get(id);
    if (shared !== undefined) {
      for (const name of applySharedToImports ? windowsNames : [model]) {
        overrides.shared[`builtin:${name}`] = shared;
        if (applySharedToImports) overrides.shared[name] = shared;
      }
    }
    if (windows !== undefined) {
      for (const name of windowsNames) overrides.windows[name] = windows;
    }
    if (windowsStride !== undefined) overrides.windowsStrides[model] = windowsStride;
  }
}
