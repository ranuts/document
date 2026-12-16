import { modelSourceIdentity, resolveModelArtifactUrl, resolveModelConfig, type ModelSource } from './model-source';
/** Delete model weights/config only. WASM may be shared by other cached models. */
export async function deleteCachedModel(modelId: string, source: ModelSource = {}): Promise<void> {
  const { deleteModelInCache, deleteChatConfigInCache, prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  const config = resolveModelConfig(prebuiltAppConfig, modelId, source);
  await deleteModelInCache(modelId, config);
  await deleteChatConfigInCache(modelId, config);
}

export interface CachedModelSource extends ModelSource {
  id: string;
  label: string;
}
const CATALOG_KEY = 'agent-model-cache-catalog-v1';
/** The catalog is a hint; storage is checked again before showing or deleting a model. */
export function rememberedModelSources(): CachedModelSource[] {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(CATALOG_KEY) ?? '[]');
    if (!Array.isArray(entries)) return [];
    return entries
      .filter((entry): entry is CachedModelSource => {
        if (!entry || typeof entry.id !== 'string' || typeof entry.label !== 'string') return false;
        try {
          return [entry.modelUrl, entry.modelLibUrl].every((value) => {
            if (value === undefined) return true;
            if (typeof value !== 'string') return false;
            resolveModelArtifactUrl(value);
            return true;
          });
        } catch {
          return false;
        }
      })
      .slice(0, 32);
  } catch {
    return [];
  }
}
export function rememberModelSource(entry: CachedModelSource): void {
  try {
    const identity = modelSourceIdentity(entry.id, entry);
    const entries = rememberedModelSources().filter((item) => modelSourceIdentity(item.id, item) !== identity);
    localStorage.setItem(CATALOG_KEY, JSON.stringify([...entries, entry].slice(-32)));
  } catch {
    /* Cache remains usable when preference storage is unavailable. */
  }
}
