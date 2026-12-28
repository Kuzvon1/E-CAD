import { describe, expect, it } from 'vitest';
import config from '../../electron.vite.config';

interface EmittedAsset {
  fileName: string;
  source: Uint8Array;
}

describe('Lizenzen im Build (N9)', () => {
  it('legt NOTICE, LICENSE und die Schriftlizenz neben das Renderer-Bundle', () => {
    const { renderer } = config as unknown as {
      renderer: {
        plugins: {
          name?: string;
          generateBundle?: (this: { emitFile: (asset: EmittedAsset) => void }) => void;
        }[];
      };
    };
    const plugin = renderer.plugins.flat().find((p) => p.name === 'ecad-licenses');
    const emitted = new Map<string, string>();
    plugin?.generateBundle?.call({
      emitFile: (asset) => emitted.set(asset.fileName, new TextDecoder().decode(asset.source)),
    });
    expect([...emitted.keys()].sort()).toEqual([
      'licenses/LICENSE.txt',
      'licenses/NOTICE.txt',
      'licenses/NotoSans-OFL.txt',
    ]);
    expect(emitted.get('licenses/NOTICE.txt')).toContain('AutomationML');
    expect(emitted.get('licenses/NOTICE.txt')).toMatch(/^Copyright \d{4} ECAD Studio\r?$/m);
    expect(emitted.get('licenses/LICENSE.txt')).toContain('Apache License');
  });
});
