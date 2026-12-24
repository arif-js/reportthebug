import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { raditailPreset } from 'raditail/theme';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

export default {
  content: [
    join(here, 'src/**/*.{ts,tsx,html}'),
    join(here, '../ui-kit/src/**/*.{ts,tsx}'),
    join(dirname(require.resolve('raditail/package.json')), 'dist/**/*.{js,mjs}'),
  ],
  presets: [raditailPreset],
  darkMode: 'media',
};
