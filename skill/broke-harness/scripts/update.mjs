import { workspace, json } from '../lib/safe-files.mjs';
import { preview, upgrade } from '../lib/manifest.mjs';
import { argumentsFor, cli, previewView } from '../lib/cli.mjs';

await cli(async () => {
  const args = argumentsFor(process.argv.slice(2), ['--target', '--dry-run', '--approve','--summary','--diff']);
  if ((args['--summary'] || args['--diff']) && !args['--dry-run']) throw new Error('Preview views require --dry-run');
  if (Boolean(args['--dry-run']) === Boolean(args['--approve'])) {
    throw new Error('Usage: node update.mjs [--target <workspace-path>] --dry-run | --approve <preview-hash>');
  }
  const root = await workspace(args['--target'] ?? process.cwd());
  const result = args['--dry-run'] ? await preview(root, undefined, { update: true }) : await upgrade(root, args['--approve']);
  console.log(json(args['--dry-run'] ? previewView(result, args) : result));
});
