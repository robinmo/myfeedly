const fs = require('fs');
const https = require('https');
const http = require('http');

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    client.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(fetchText(res.headers.location));
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

function parseFullContent(xml) {
  const map = new Map();
  const entries = xml.match(/<(entry|item)[\s\S]*?<\/\1>/gi) || [];
  for (const entry of entries) {
    const linkMatch = entry.match(/<link[^>]*href=["']([^"']+)["']/i) || entry.match(/<link>([^<]+)<\/link>/i);
    const contentMatch = entry.match(/<(content|content:encoded)[^>]*>([\s\S]*?)<\/\1>/i);
    if (linkMatch && contentMatch) {
      const link = linkMatch[1].trim();
      let rawHtml = contentMatch[2]
        .replace(/<!\[CDATA\[/g, '')
        .replace(/\]\]>/g, '')
        .trim();
      if (rawHtml.length > 50) {
        map.set(link, rawHtml);
      }
    }
  }
  return map;
}

async function run() {
  const cachePath = './public/cache.json';
  if (!fs.existsSync(cachePath)) return;

  const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  const allArticles = [];

  for (const source of cache.sources || []) {
    try {
      const xml = await fetchText(source.feedUrl);
      const fullMap = parseFullContent(xml);
      for (const article of source.articles || []) {
        if (fullMap.has(article.link)) {
          article.content = fullMap.get(article.link);
        }
        allArticles.push({ ...article, sourceTitle: source.title });
      }
    } catch (err) {
      console.error(`抓取失败 ${source.title}:`, err.message);
      for (const article of source.articles || []) {
        allArticles.push({ ...article, sourceTitle: source.title });
      }
    }
  }

  // 按发布时间倒序排列
  allArticles.sort((a, b) => new Date(b.publishedOn) - new Date(a.publishedOn));
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2));

  // 生成包含完整正文的 Feedly 风格网页
  const sourcesList = [...new Set(allArticles.map(a => a.sourceTitle))];
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>RSS 全文阅读器</title>
  <style>
    :root { --primary: #2bb24c; --border: #e1e4e8; --bg-sub: #f6f8fa; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 840px; margin: 0 auto; padding: 24px 16px 64px; color: #24292f; line-height: 1.75; }
    header { border-bottom: 2px solid var(--primary); padding-bottom: 12px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: baseline; }
    header h1 { margin: 0; font-size: 22px; }
    #filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--border); }
    .pill { padding: 4px 12px; border-radius: 16px; font-size: 13px; background: var(--bg-sub); color: #57606a; border: 1px solid var(--border); cursor: pointer; }
    .pill.active { background: var(--primary); color: #fff; border-color: var(--primary); font-weight: 500; }
    .card { border-bottom: 1px solid var(--border); padding: 16px 0; }
    summary { list-style: none; cursor: pointer; outline: none; }
    summary::-webkit-details-marker { display: none; }
    .meta { font-size: 13px; color: #8c959f; margin-bottom: 4px; }
    .title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
    summary:hover .title, details[open] .title { color: var(--primary); }
    .desc { font-size: 14px; color: #57606a; margin: 0; }
    details[open] .desc { display: none; }
    .content { margin-top: 16px; padding: 20px; background: #fafbfc; border: 1px solid var(--border); border-radius: 8px; overflow-wrap: break-word; }
    .content img { max-width: 100% !important; height: auto !important; border-radius: 6px; margin: 12px 0; }
    .content pre { background: #f0f2f5; padding: 12px; border-radius: 6px; overflow-x: auto; }
    .actions { margin-top: 20px; padding-top: 12px; border-top: 1px dashed var(--border); display: flex; justify-content: space-between; font-size: 13px; }
    .actions a, .actions span { color: var(--primary); text-decoration: none; cursor: pointer; font-weight: 500; }
  </style>
</head>
<body>
  <header>
    <h1>我的 RSS 阅读器</h1>
    <span style="font-size:13px;color:#8c959f;">点击标题原地展开完整图文</span>
  </header>
  <div id="filters">
    <button class="pill active" onclick="filterSource('ALL', this)">全部 (${allArticles.length})</button>
    ${sourcesList.map(s => `<button class="pill" onclick="filterSource('${s.replace(/'/g, "\\'")}', this)">${s} (${allArticles.filter(a => a.sourceTitle === s).length})</button>`).join('')}
  </div>
  <main>
    ${allArticles.map(a => `
      <article class="card" data-source="${a.sourceTitle}">
        <details>
          <summary>
            <div class="meta"><strong>${a.sourceTitle}</strong> · ${new Date(a.publishedOn).toLocaleDateString('zh-CN')}</div>
            <h2 class="title">${a.title}</h2>
            <p class="desc">${a.description || ''}</p>
          </summary>
          <div class="content">
            ${a.content || `<p>${a.description || ''}</p>`}
            <div class="actions">
              <span onclick="this.closest('details').removeAttribute('open')">↑ 收起全文</span>
              <a href="${a.link}" target="_blank" rel="noopener">↗ 访问原始网页</a>
            </div>
          </div>
        </details>
      </article>
    `).join('')}
  </main>
  <script>
    function filterSource(src, btn) {
      document.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.card').forEach(c => {
        c.style.display = (src === 'ALL' || c.dataset.source === src) ? '' : 'none';
      });
    }
  </script>
</body>
</html>`;

  fs.writeFileSync('./public/index.html', html);
  console.log('全文网页生成完毕！');
}

run();
