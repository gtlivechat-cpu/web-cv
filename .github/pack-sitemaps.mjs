// Run once on the rendered Pages artifact, never on the Jekyll sources.
import { cpSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { basename, join } from 'node:path';
import assert from 'node:assert/strict';

const root = '_site';
const output = '_published';
const index = 'sitemap.xml';
const read = name => readFileSync(join(root, name));
const textMap = /^sitemap-[a-z0-9-]+\.txt$/;
const cachedMap = /^sitemap-(?:tautan-(?:0[1-9]|1[0-8])|(?:edisi-[1-4]|wawasan)-(?:id|en|ms|fr|es))\.txt\.gz$/;
const base = read('robots.txt').toString().match(/^Sitemap: (https:\/\/[^\s?#]+\/)sitemap\.xml$/m)?.[1];
assert.ok(base && new URL(base).href === base && !new URL(base).username);
assert.ok(!existsSync(output) && !lstatSync(root).isSymbolicLink());
const expected = readdirSync(root).filter(s => textMap.test(s)).sort();
assert.ok(expected.length && existsSync(join(root, 'index.html')));

// Publish from a separate tree so that the original build stays available for comparison.
cpSync(root, output, {
  recursive: true, force: false, errorOnExist: true,
  filter(path) {
    const name = basename(path);
    if (name.startsWith('.')) return false;
    const info = lstatSync(path);
    assert.ok(info.isFile() || info.isDirectory());
    return path !== join(root, index) && !((textMap.test(name) || cachedMap.test(name)) && path === join(root, name));
  }
});
const write = (name, data) => writeFileSync(join(output, name), data, { flag: 'wx' });
const packed = [];
const cache = new Set();
const source = read(index).toString('utf8').replace(/\s*<sitemap><loc>([^<]+\.txt\.gz)<\/loc><\/sitemap>/g, (_, url) => {
  const name = url.slice(base.length);
  assert.ok(url.startsWith(base) && cachedMap.test(name) && !cache.has(name));
  cache.add(name);
  return '';
});
const result = source.replace(/<sitemap><loc>([^<]+)<\/loc><\/sitemap>/g, (item, url) => {
  assert.ok(url.startsWith(base));
  const name = url.slice(base.length);
  assert.match(name, /^sitemap-[a-z0-9-]+\.(txt|xml)$/);
  assert.ok(lstatSync(join(root, name)).isFile());
  if (!textMap.test(name)) return item;
  let body = read(name);
  const sibling = name + '.gz';
  if (cache.has(sibling)) {
    assert.ok(lstatSync(join(root, sibling)).isFile() && body.indexOf(10) === body.length - 1);
    const tail = gunzipSync(read(sibling), {maxOutputLength: 52428800 - body.length});
    body = Buffer.concat([body, tail]);
    cache.delete(sibling);
  }
  assert.ok(body.length <= 52428800);
  const lines = body.toString('utf8').trimEnd().split('\n');
  assert.ok(lines.length > 0 && lines.length <= 50000);
  assert.ok(lines.every(line => line.startsWith(base) && !/[\s<>#{}]/.test(line)));
  // Keep the original URL a valid text sitemap. Its sibling contains the remaining URLs.
  if (lines.length === 1) {
    write(name, body);
    packed.push(name);
    return item;
  }
  const split = body.indexOf(10) + 1;
  const first = body.subarray(0, split);
  const rest = body.subarray(split);
  const data = gzipSync(rest, {level: 6});
  assert.ok(split && gunzipSync(data).equals(rest));
  write(name, first);
  write(name + '.gz', data);
  packed.push(name);
  return item + '\n  <sitemap><loc>' + url + '.gz</loc></sitemap>';
});
assert.equal(cache.size, 0);
assert.deepEqual(packed.sort(), expected);
assert.ok((result.match(/<loc>/g) || []).length <= 50000 && Buffer.byteLength(result) <= 52428800);
write(index, result);
const bytes = readdirSync(output, {recursive: true}).reduce((size, name) => {
  const info = lstatSync(join(output, name));
  return size + (info.isFile() ? info.size : 0);
}, 0);
console.log('Text sitemaps', packed.length, 'published bytes', bytes, 'space remaining', 1000000000 - bytes);
assert.ok(bytes <= 1000000000 - 150 * 1024 * 1024, 'Pages reserve below 150 MiB');
