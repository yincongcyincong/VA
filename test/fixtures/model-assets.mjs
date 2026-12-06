export const modelAssets = process.env.VA_MODEL_ASSETS;
export const skipRemoteModelTests = !modelAssets && 'Set VA_MODEL_ASSETS to a checkout of VA-models';
