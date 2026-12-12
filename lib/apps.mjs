/* 站点与 APP 目录：新加一个 APP，就是往 APPS 里加一条 + 放一个 apps/<id>/ 目录，主页会自动出现入口 */

export const SITE = {
  title: '应用台',
  tagline: '自用的小工具都放这里，点开就用',
  footer: '新做的 APP 会陆续加到这里',
};

/**
 * 每条 APP：
 * id       目录名，只能用字母/数字/短横线，对应 apps/<id>/
 * name     卡片标题
 * tagline  一句话说明，卡片副标题
 * desc     更具体的一段介绍，可以留空
 * tags     几个关键词，卡片底部小标签
 * mark     卡片左侧的方块字（一个汉字或字母）
 * accent   主色，卡片图标和强调色
 * status   ready = 能用了；building = 还在做
 */
export const APPS = [
  {
    id: 'regression-board',
    name: '拟合看板',
    tagline: '历史走势 + 自定义核函数拟合',
    desc: '取股票、指数、ETF 的历史K线，用自己写的函数拟合价格走势；可以只挑一段数据拟合，算好的核函数能存下来随时载入。',
    tags: ['K线', '最小二乘', '存档复用'],
    mark: '拟',
    accent: '#ffb547',
    status: 'ready',
  },
  {
    id: 'watchlist',
    name: '自选',
    tagline: '今天涨了多少，一眼看完',
    desc: '把常看的股票和指数放在一页：每张卡片一条当日分时缩略图和涨跌幅，点进去看分时、日线、周线、月线。',
    tags: ['自选股', '分时', 'K线'],
    mark: '自',
    accent: '#35e0ff',
    status: 'ready',
  },
  {
    id: 'trend-lab',
    name: '趋势检验',
    tagline: '指标灵不灵，和走势摆一起看',
    desc: '上方是标的历史走势，下方按需加趋势指标，X 轴共用；每个指标还会统计历史信号的事后表现，帮你看哪个信号真能指出趋势。',
    tags: ['趋势指标', '信号回测', 'MACD/ADX'],
    mark: '趋',
    accent: '#74f2cf',
    status: 'ready',
  },
  {
    id: 'bond-stock',
    name: '股债对照',
    tagline: '股票和债券，长期谁跑赢',
    desc: '中国和美国各一对：股票价格与债券价格同框，配股债比、10 年期收益率、滚动相关性。美国债券回到 1990 年，和标普500 同一天起；数据每天自动更新。',
    tags: ['中美对比', '股债比', '长周期'],
    mark: '债',
    accent: '#e0705f',
    status: 'ready',
  },
];

/** 主页和接口共用的精简列表 */
export function listApps() {
  return APPS.map((app) => ({
    id: app.id,
    name: app.name,
    tagline: app.tagline,
    desc: app.desc ?? '',
    tags: Array.isArray(app.tags) ? app.tags : [],
    mark: app.mark ?? app.name.slice(0, 1),
    accent: app.accent ?? '#4f46e5',
    status: app.status ?? 'ready',
    href: `/apps/${app.id}/`,
  }));
}

export function findApp(id) {
  return APPS.find((app) => app.id === id) ?? null;
}

/** APP 的 id 只允许小写字母、数字和短横线，避免路径拼接出花样 */
export function isValidAppId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
}

/**
 * 把 /apps/<id>/xxx 解析成磁盘路径。
 * 返回 { path } 或 { error }，越界和非法 id 都在这里挡掉。
 */
export function resolveAppAsset(appRoot, relPath) {
  const clean = String(relPath ?? '').replace(/^\/+/, '');
  const target = relPath === '' || relPath === '/' ? `${appRoot}/index.html` : `${appRoot}/${clean}`;
  const normalizedRoot = appRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalized = target.replace(/\\/g, '/');
  if (normalized !== normalizedRoot && !normalized.startsWith(`${normalizedRoot}/`)) {
    return { error: '越界路径' };
  }
  if (normalized.split('/').includes('..')) return { error: '越界路径' };
  return { path: normalized };
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCard(app) {
  const tags = app.tags.map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join('');
  const badge = app.status === 'building' ? '<span class="badge-soon">在做了</span>' : '';
  return `<a class="app-card" href="${escapeHtml(app.href)}" style="--app-accent:${escapeHtml(app.accent)}">
        <span class="app-mark" aria-hidden="true">${escapeHtml(app.mark)}</span>
        <span class="app-body">
          <span class="app-head">
            <span class="app-name">${escapeHtml(app.name)}</span>
            ${badge}
          </span>
          <span class="app-tagline">${escapeHtml(app.tagline)}</span>
          ${app.desc ? `<span class="app-desc">${escapeHtml(app.desc)}</span>` : ''}
          ${tags ? `<span class="app-tags">${tags}</span>` : ''}
        </span>
        <span class="app-go" aria-hidden="true">打开 →</span>
      </a>`;
}

/** 把主页模板里的占位符换成真实的 APP 卡片 */
export function renderHome(template, site = SITE, apps = listApps()) {
  const cards = apps.map(renderCard).join('\n      ');
  return String(template)
    .replaceAll('{{SITE_TITLE}}', escapeHtml(site.title))
    .replaceAll('{{SITE_TAGLINE}}', escapeHtml(site.tagline))
    .replaceAll('{{SITE_FOOTER}}', escapeHtml(site.footer))
    .replaceAll('{{APP_COUNT}}', String(apps.length))
    .replace('{{APP_CARDS}}', cards);
}
