/* 站点 APP 目录与主页渲染自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { APPS, SITE, findApp, isValidAppId, listApps, renderHome, resolveAppAsset } from '../lib/apps.mjs';

test('APP 目录：id 合法且不重复', () => {
  const ids = APPS.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'id 不能重复');
  for (const id of ids) assert.ok(isValidAppId(id), `${id} 不是合法 id`);
});

test('APP 目录：必需字段齐全', () => {
  for (const app of APPS) {
    assert.ok(app.name, `${app.id} 缺 name`);
    assert.ok(app.tagline, `${app.id} 缺 tagline`);
    assert.ok(['ready', 'building'].includes(app.status ?? 'ready'), `${app.id} status 不对`);
  }
});

test('id 校验挡掉路径花样', () => {
  assert.equal(isValidAppId('regression-board'), true);
  assert.equal(isValidAppId('../etc'), false);
  assert.equal(isValidAppId('a/b'), false);
  assert.equal(isValidAppId('Regression'), false);
  assert.equal(isValidAppId(''), false);
  assert.equal(isValidAppId(null), false);
});

test('listApps 给每张卡片带上可点的地址', () => {
  const apps = listApps();
  assert.equal(apps.length, APPS.length);
  for (const a of apps) {
    assert.equal(a.href, `/apps/${a.id}/`);
    assert.ok(a.mark);
    assert.ok(Array.isArray(a.tags));
  }
  assert.ok(findApp('regression-board'));
  assert.equal(findApp('nope'), null);
});

test('resolveAppAsset：正常路径与默认首页', () => {
  const root = 'C:/site/apps/demo';
  assert.equal(resolveAppAsset(root, '').path, 'C:/site/apps/demo/index.html');
  assert.equal(resolveAppAsset(root, '/').path, 'C:/site/apps/demo/index.html');
  assert.equal(resolveAppAsset(root, 'css/a.css').path, 'C:/site/apps/demo/css/a.css');
  assert.equal(resolveAppAsset(root, '/js/app.js').path, 'C:/site/apps/demo/js/app.js');
});

test('resolveAppAsset：拦掉越界', () => {
  const root = 'C:/site/apps/demo';
  assert.equal(resolveAppAsset(root, '../secret.txt').error, '越界路径');
  assert.equal(resolveAppAsset(root, 'css/../../secret.txt').error, '越界路径');
  assert.equal(resolveAppAsset('C:/site/apps/demo', '/../other/file').error, '越界路径');
});

test('主页模板替换：卡片、计数、标题都填上', () => {
  const template = '<h1>{{SITE_TITLE}}</h1><p>{{SITE_TAGLINE}}</p><i>{{APP_COUNT}}</i><div>{{APP_CARDS}}</div><footer>{{SITE_FOOTER}}</footer>';
  const apps = listApps();
  const html = renderHome(template, SITE, apps);
  assert.ok(html.includes(SITE.title));
  assert.ok(html.includes(SITE.tagline));
  assert.ok(html.includes(String(apps.length)));
  assert.ok(html.includes('href="/apps/regression-board/"'));
  assert.ok(html.includes('拟合看板'));
  assert.ok(!html.includes('{{'));
});

test('主页卡片会对字段做转义', () => {
  const apps = [
    { id: 'x', name: '<script>bad</script>', tagline: 'a & b', desc: '', tags: ['<b>'], mark: '<', accent: '#000', status: 'ready', href: '/apps/x/' },
  ];
  const html = renderHome('<div>{{APP_CARDS}}</div>', SITE, apps);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('a &amp; b'));
});

test('一个 APP 时也能渲染出卡片，不会空着', () => {
  const html = renderHome('<div>{{APP_CARDS}}</div>', SITE, listApps().slice(0, 1));
  assert.ok(html.includes('app-card'));
  assert.equal((html.match(/class="app-card"/g) || []).length, 1);
});
