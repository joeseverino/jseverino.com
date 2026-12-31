// The GritQL plugins biome.jsonc applies, each run over one fixture by the pinned Biome. A plugin
// matches Biome's syntax tree by node name, so a release that renames a node would otherwise leave
// it matching nothing. An .astro fixture holds a script rule to that file's frontmatter and <script>.

import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';
import { spawnResult } from '../../bin/lib/run.ts';
import { siteRoot } from '../../src/lib/site-root.ts';
import { tempDir, write } from './helpers/fs.ts';

// Biome's rdjson report (reviewdog's diagnostic format).
interface Report {
  diagnostics: { code: { value: string }; location: { range: { start: { line: number; column: number }; end: { line: number; column: number } } } }[];
}

interface Finding {
  // `plugin` for a GritQL plugin, else the lint rule's name.
  rule: string;
  // The flagged line, trimmed.
  line: string;
  // The source text the finding spans, when it starts and ends on one line.
  text: string;
}

// Biome over one fixture file, under a scratch config that loads the named tests/<name>.grit
// plugins, the one lint rule a plugin shares its job with, and the parser .astro scripts need.
function findings(plugins: string[], file: string, lines: string[]): Finding[] {
  const dir = tempDir('biome-');
  write(
    path.join(dir, 'biome.json'),
    JSON.stringify({
      root: true,
      plugins: plugins.map((name) => path.join(siteRoot, `tests/${name}.grit`)),
      linter: { rules: { preset: 'none', style: { noHexColors: 'error' } } },
      html: { experimentalFullSupportEnabled: true },
    }),
  );
  write(path.join(dir, file), `${lines.join('\n')}\n`);
  // From the checkout, where mise resolves the pinned Biome; the config is the scratch one.
  const result = spawnResult('biome', ['lint', `--config-path=${dir}`, '--reporter=rdjson', path.join(dir, file)], { cwd: siteRoot });
  assert.equal(result.error, undefined, result.error);
  const { diagnostics } = JSON.parse(result.stdout) as Report;
  return diagnostics.map(({ code, location: { range } }) => {
    const line = lines[range.start.line - 1] ?? '';
    const text = range.start.line === range.end.line ? line.slice(range.start.column - 1, range.end.column - 1) : '';
    return { rule: code.value, line: line.trim(), text };
  });
}

const flagged = (plugins: string[], file: string, lines: string[]): string[] => findings(plugins, file, lines).map(({ line }) => line);

describe('client-html-sinks and view-transition-hooks', () => {
  const sinks = (file: string, lines: string[]) => flagged(['client-html-sinks', 'view-transition-hooks'], file, lines);

  test('an innerHTML or outerHTML assignment and an insertAdjacentHTML call are refused', () => {
    const source = [
      "document.body.innerHTML = '<b>x</b>';",
      "document.body.firstElementChild!.outerHTML += '<i>y</i>';",
      "document.body.insertAdjacentHTML('beforeend', '<hr>');",
    ];
    assert.deepEqual(sinks('fixture.ts', source), source);
  });

  test('reading the markup and assigning text pass', () => {
    const source = ['const markup = document.body.innerHTML;', 'document.body.textContent = markup;'];
    assert.deepEqual(sinks('fixture.ts', source), []);
  });

  test("a listener for Astro's after-swap event is refused", () => {
    assert.deepEqual(sinks('fixture.ts', ["document.addEventListener('astro:after-swap', () => {});"]), [
      "document.addEventListener('astro:after-swap', () => {});",
    ]);
  });

  test('both rules reach an .astro file, in its frontmatter and in a <script> element', () => {
    const source = [
      '---',
      "document.body.innerHTML = '';",
      '---',
      '<div></div>',
      '<script>',
      "  document.addEventListener('astro:after-swap', () => {});",
      "  document.addEventListener('DOMContentLoaded', () => {});",
      '</script>',
    ];
    assert.deepEqual(sinks('Fixture.astro', source), [source[1], source[5]?.trim()]);
  });
});

describe('literal-colors and literal-font-sizes', () => {
  const values = (css: string[]) => findings(['literal-colors', 'literal-font-sizes'], 'fixture.css', css).map(({ rule, text }) => `${rule} ${text}`);

  test('a hex color, an rgb() or hsl() call, and a named color are each refused', () => {
    const css = [
      '.a {',
      '  color: #fff;',
      '  background: rgb(0 0 0);',
      '  border-color: HSLA(0 0% 0% / 50%);',
      '  outline-color: Red;',
      '  --accent: navy;',
      '}',
    ];
    assert.deepEqual(values(css).sort(), ['lint/style/noHexColors #fff', 'plugin HSLA(0 0% 0% / 50%)', 'plugin Red', 'plugin navy', 'plugin rgb(0 0 0)']);
  });

  test('every named color in one value is refused, inside a function too', () => {
    assert.deepEqual(values(['.a {', '  background-image: linear-gradient(blue, white);', '}']), ['plugin blue', 'plugin white']);
  });

  test('tokens, color-mix(), system colors, and a color word naming something else pass', () => {
    const css = [
      '#red .tan {',
      '  color: var(--color-primary);',
      '  fill: currentcolor;',
      '  stroke: Highlight;',
      '  box-shadow: 0 0 0 color-mix(in oklch, var(--a), transparent);',
      '  animation-name: tan;',
      '  font-family: Gold, sans-serif;',
      '  grid-area: red;',
      '}',
    ];
    assert.deepEqual(values(css), []);
  });

  test('a rem, px or em font size is refused, in font-size and the font shorthand', () => {
    const css = ['.a {', '  font-size: 1.25rem;', '  font: 600 14PX/1.2 serif;', '  font-size: calc(1rem + 2px);', '  font-size: 0.9em;', '}'];
    assert.deepEqual(values(css).sort(), ['plugin 0.9em', 'plugin 1.25rem', 'plugin 14PX', 'plugin 1rem', 'plugin 2px']);
  });

  test('a font token, a token definition, and a length on another property pass', () => {
    const css = [
      '.a {',
      '  font-size: var(--font-sm);',
      '  font: 600 var(--font-body) / 1.4 var(--font-family-sans);',
      '  --font-xl: 2rem;',
      '  line-height: 1.5em;',
      '  padding: 1rem;',
      '}',
    ];
    assert.deepEqual(values(css), []);
  });
});

describe('type-escapes', () => {
  const escapes = (file: string, lines: string[]) => flagged(['type-escapes'], file, lines);

  test('a cast to never or through unknown is refused, and a cast to a named type is not', () => {
    const lines = [
      'const anything = JSON.parse(text) as never;',
      'const widened = (window as unknown as { turnstile: object }).turnstile;',
      'const typed = JSON.parse(text) as { ok: boolean };',
      'const unchecked = JSON.parse(text) as unknown;',
    ];
    assert.deepEqual(escapes('fixture.ts', lines), lines.slice(0, 2));
  });

  test('the rule reaches an .astro file, in its frontmatter and in a <script> element', () => {
    const lines = [
      '---',
      'const props = Astro.props as never;',
      '---',
      '<script>',
      '  const box = document.body as unknown as HTMLDialogElement;',
      '</script>',
    ];
    assert.deepEqual(escapes('Fixture.astro', lines), [lines[1], lines[4]?.trim()]);
  });
});

describe('vacuous-assertions', () => {
  const vacuous = (lines: string[]) => flagged(['vacuous-assertions'], 'fixture.test.ts', lines);

  test('an inequality against an empty list or a fresh object, array or instance is refused', () => {
    const source = [
      'assert.notDeepEqual(problems(), []);',
      'assert.notDeepStrictEqual(problems(), []);',
      'assert.notEqual(colors(), { panel: 1 });',
      'assert.notEqual([1], value);',
      'assert.notStrictEqual(value, new Map());',
    ];
    assert.deepEqual(vacuous(source), source);
  });

  test('an inequality between two results, or against a primitive, passes', () => {
    assert.deepEqual(vacuous(['assert.notEqual(result.code, 0);', 'assert.notDeepEqual(before, after);', 'assert.notEqual(hash(a), hash(b));']), []);
  });
});
