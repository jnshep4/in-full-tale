// esbuild plugin for the demo build. Replaces each region module past `keep` with an empty region that
// keeps its id, name and theme, so the hub, tally sheet and gateway labels still work but none of its rooms ship.
import { readFileSync } from 'node:fs';

export const stubRegions = (keep) => ({
  name: 'stub-regions',
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/]data[\\/]r(\d+)\.js$/ }, (args) => {
      const n = +args.path.match(/r(\d+)\.js$/)[1];
      if (n <= keep) return null;
      const src = readFileSync(args.path, 'utf8');
      const m = src.match(/export const (region\d+) = \{\s*id: (\d+), name: ('[^']*'), theme: ('[^']*')/);
      if (!m) throw new Error(`can't read the header of region ${n}`);
      return { contents: `export const ${m[1]} = { id: ${m[2]}, name: ${m[3]}, theme: ${m[4]}, complete: false, start: null, rooms: [] };`, loader: 'js' };
    });
  },
});
