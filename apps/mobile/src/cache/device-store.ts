import { clearMediaResources } from "../cards/media-resource";
// Web preview retains private display data only in memory, like its auth session.
import { MemoryCacheStore } from "./store";
class WebCacheStore extends MemoryCacheStore {
  async destroy() {
    await super.destroy();
    await clearMediaResources();
  }
}
export const createCacheStore = () => new WebCacheStore();
