// Builds generated sources that tests import (the report viewer runtime).
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export default function setup() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  execFileSync(process.execPath, [join(root, 'packages/report-viewer/scripts/build-runtime.mjs')], { stdio: 'inherit' });
}
