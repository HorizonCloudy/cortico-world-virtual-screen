/** 包入口：默认导出 `WorldDefinition`，加载器按 `cortico.kind === 'world'` 认它。 */
import { VIRTUAL_SCREEN_WORLD } from './definition.ts';

export default VIRTUAL_SCREEN_WORLD;
export { VIRTUAL_SCREEN_WORLD };
export type { VsConfigSection, VsInputMode } from './config.ts';
