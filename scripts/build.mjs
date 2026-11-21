import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const root = new URL('../assets/', import.meta.url);
await mkdir(root, { recursive: true });
await copyFile(require.resolve('markdown-it/dist/markdown-it.min.js'), new URL('markdown-it.js', root));
const languages = ['javascript', 'typescript', 'python', 'bash', 'json', 'xml', 'css'];
let bundle = '(()=>{const modules={};\n';
for (const name of ['core', ...languages.map(x => 'languages/' + x)]) {
  bundle += `modules[${JSON.stringify(name)}]=function(module,exports){\n${await readFile(require.resolve('highlight.js/lib/' + name), 'utf8')}\n};\n`;
}
bundle += 'function load(name){const m={exports:{}};modules[name](m,m.exports);return m.exports}const hljs=load("core");';
for (const lang of languages) bundle += `hljs.registerLanguage('${lang}',load('languages/${lang}'));`;
bundle += 'window.hljs=hljs;})();\n';
await writeFile(new URL('highlight.js', root), bundle);
await copyFile(require.resolve('highlight.js/styles/github-dark.css'), new URL('highlight.css', root));
for (const dependency of ['markdown-it', 'highlight.js']) {
  await copyFile(join(dirname(require.resolve(dependency + '/package.json')), 'LICENSE'), new URL(dependency + '.LICENSE', root));
}
console.log('Built local Markdown and seven-language highlighting assets.');
