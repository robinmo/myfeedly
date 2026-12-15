const fs = require('fs');
const https = require('https');
const http = require('http');

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 10000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(fetchUrl(new URL(res.headers.location, url).href));
      }
      if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode}`));
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function unescapeXml(str) {
  return str
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&').trim();
}

function extractEntries(xml, feedUrl) {
  const titleTag = xml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const feedName = titleTag ? unescapeXml(titleTag[1]).replace(/<[^>]+>/g, '') : feedUrl;
  const origin = new URL(feedUrl).origin;
  const list = [];
  const blocks = xml.match(/<(entry|item)[\s\S]*?<\/\1>/gi) || [];

  for (const b of blocks.slice(0, 15)) {
    const t = b.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const l = b.match(/<link[^>]*href=["']([^"']+)["']/i) || b.match(/<link>([\s\S]*?)<\/link>/i);
    const d = b.match(/<(published|pubDate|updated)[^>]*>([\s\S]*?)<\/\1>/i);
    const c = b.match(/<(content|content:encoded)[^>]*>([\s\S]*?)<\/\1>/i);
    const s = b.match(/<(summary|description)[^>]*>([\s\S]*?)<\/\1>/i);
    if (!t || !l) continue;

    let bodyHtml = c ? unescapeXml(c[2]) : (s ? unescapeXml(s[2]) : '');
    bodyHtml = bodyHtml.replace(/src=["'](?:\.\.\/)+([^"']+)["']/gi, `src="${origin}/$1"`)
                       .replace(/src=["']\/([^"']+)["']/gi, `src="${origin}/$1"`);

    list.push({
      title: unescapeXml(t[1]).replace(/<[^>]+>/g, ''),
      link: unescapeXml(l[1]),
      date: d ? new Date(unescapeXml(d[2])).toISOString() : new Date().toISOString(),
      snippet: bodyHtml.replace(/<[^>]+>/g, '').slice(0, 130) + '...',
      html: bodyHtml,
      feedName
    });
  }
  return list;
}

async function main() {
  const cfg = fs.readFileSync('./osmosfeed.yaml', 'utf8');
  const urls = cfg.split('\n').map(l => l.trim().match(/^-\s*href:\s*(.+)$/)?.[1]?.trim()).filter(Boolean);

  let posts = [];
  for (const u of urls) {
    try {
      const xml = await fetchUrl(u);
      posts = posts.concat(extractEntries(xml, u));
    } catch (e) {
      console.error('Skip:', u, e.message);
    }
  }

  posts.sort((a, b) => new Date(b.date) - new Date(a.date));
  if (!fs.existsSync('./public')) fs.mkdirSync('./public');
  const feeds = [...new Set(posts.map(p => p.feedName))];

  const page = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>RSS 阅读器</title>
  <style>
    :root { --green: #2bb24c; --line: #e1e4e8; --gray: #8c959f; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 840px; margin: 0 auto; padding: 20px 16px 60px; color: #24292f; line-height: 1.75; }
    header { border-bottom: 2px solid var(--green); padding-bottom: 12px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
    header h1 { margin: 0; font-size: 20px; }
    .toolbar { display: flex; gap: 8px; }
    .btn { padding: 5px 12px; border-radius: 6px; font-size: 13px; border: 1px solid var(--line); background: #fff; cursor: pointer; color: #24292f; }
    .btn.on { background: var(--green); color: #fff; border-color: var(--green); }
    #tags { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
    .tag { padding: 4px 11px; border-radius: 15px; font-size: 13px; background: #f6f8fa; color: #57606a; border: 1px solid var(--line); cursor: pointer; }
    .tag.active { background: var(--green); color: #fff; border-color: var(--green); }
    .post { border-bottom: 1px solid var(--line); padding: 15px 0; }
    summary { list-style: none; cursor: pointer; }
    summary::-webkit-details-marker { display: none; }
    .info { font-size: 13px; color: var(--gray); margin-bottom: 4px; }
    .headline { font-size: 18px; font-weight: 600; margin: 0 0 6px; transition: color 0.15s; }
    .post.is-read .headline { color: var(--gray); font-weight: 400; }
    summary:hover .headline { color: var(--green); }
    .brief { font-size: 14px; color: #57606a; margin: 0; }
    details[open] .brief { display: none; }
    .body { margin-top: 14px; padding: 18px; background: #fafbfc; border: 1px solid var(--line); border-radius: 8px; overflow-wrap: break-word; }
    .body img { max-width: 100% !important; height: auto !important; border-radius: 6px; }
    .body pre { background: #f0f2f5; padding: 12px; border-radius: 6px; overflow-x: auto; }
    .bar { margin-top: 18px; padding-top: 12px; border-top: 1px dashed var(--line); display: flex; justify-content: space-between; font-size: 13px; }
    .bar a, .bar span { color: var(--green); text-decoration: none; cursor: pointer; }
  </style>
</head>
<body>
  <header>
    <h1>我的 RSS 阅读器 <span id="unread-badge" style="font-size:13px;color:var(--green);font-weight:normal;"></span></h1>
    <div class="toolbar">
      <button class="btn" id="unread-toggle" onclick="toggleUnreadOnly()">只看未读</button>
      <button class="btn" onclick="markAllRead()">全部标为已读</button>
    </div>
  </header>
  <div id="tags">
    <button class="tag active" onclick="setFeed('ALL', this)">全部 (${posts.length})</button>
    ${feeds.map(f => `<button class="tag" onclick="setFeed('${f.replace(/'/g, "\\'")}', this)">${f} (${posts.filter(p => p.feedName === f).length})</button>`).join('')}
  </div>
  <main>
    ${posts.map(p => `
      <article class="post" data-feed="${p.feedName}" data-url="${p.link}">
        <details ontoggle="if(this.open) setRead('${p.link.replace(/'/g, "\\'")}', true)">
          <summary>
            <div class="info"><strong>${p.feedName}</strong> · ${new Date(p.date).toLocaleDateString('zh-CN')}</div>
            <h2 class="headline">${p.title}</h2>
            <p class="brief">${p.snippet}</p>
          </summary>
          <div class="body">
            ${p.html}
            <div class="bar">
              <div>
                <span onclick="this.closest('details').removeAttribute('open')">↑ 收起</span> · 
                <span onclick="event.stopPropagation(); setRead('${p.link.replace(/'/g, "\\'")}', false); this.closest('details').removeAttribute('open')">标为未读</span>
              </div>
              <a href="${p.link}" target="_blank" rel="noopener">↗ 原文链接</a>
            </div>
          </div>
        </details>
      </article>
    `).join('')}
  </main>
     <script>
    const KEY = 'rss_read_urls_v1';
    let readSet = new Set(JSON.parse(localStorage.getItem(KEY) || '[]'));
    let currentFeed = 'ALL';
    let onlyUnread = true;
    // 记录当前正在展开阅读的文章元素，确保阅读过程中绝不隐藏
    let activeOpenPost = null;

    function save() {
      localStorage.setItem(KEY, JSON.stringify([...readSet]));
      renderState();
    }

    function setRead(url, status) {
      status ? readSet.add(url) : readSet.delete(url);
      save();
    }

    function markAllRead() {
      activeOpenPost = null;
      document.querySelectorAll('.post').forEach(el => {
        if (el.style.display !== 'none') readSet.add(el.dataset.url);
      });
      save();
    }

    function toggleUnreadOnly() {
      onlyUnread = !onlyUnread;
      renderState();
    }

    function setFeed(feed, btn) {
      currentFeed = feed;
      document.querySelectorAll('.tag').forEach(t => t.classList.remove('active'));
      btn.classList.add('active');
      renderState();
    }

    function renderState() {
      let totalAll = 0;
      let totalUnread = 0;
      const feedTotalMap = new Map();
      const feedUnreadMap = new Map();

      document.getElementById('unread-toggle').classList.toggle('on', onlyUnread);

      document.querySelectorAll('.post').forEach(el => {
        const isRead = readSet.has(el.dataset.url);
        const detailsEl = el.querySelector('details');
        const isReadingNow = (el === activeOpenPost) || (detailsEl && detailsEl.hasAttribute('open'));
        const feed = el.dataset.feed;

        el.classList.toggle('is-read', isRead);
        totalAll++;
        feedTotalMap.set(feed, (feedTotalMap.get(feed) || 0) + 1);

        if (!isRead) {
          totalUnread++;
          feedUnreadMap.set(feed, (feedUnreadMap.get(feed) || 0) + 1);
        }

        const matchFeed = currentFeed === 'ALL' || feed === currentFeed;
        // 只要正在展开阅读（isReadingNow），强制保持显示，绝不消失
        const matchUnread = !onlyUnread || !isRead || isReadingNow;
        el.style.display = (matchFeed && matchUnread) ? '' : 'none';
      });

      document.querySelectorAll('#tags .tag').forEach(btn => {
        const onclickStr = btn.getAttribute('onclick') || '';
        const match = onclickStr.match(/setFeed\('(.*?)',\s*this\)/);
        if (!match) return;
        const feedKey = match[1].replace(/\\'/g, "'");
        if (feedKey === 'ALL') {
          const count = onlyUnread ? totalUnread : totalAll;
          btn.textContent = `全部 (${count})`;
        } else {
          const count = onlyUnread ? (feedUnreadMap.get(feedKey) || 0) : (feedTotalMap.get(feedKey) || 0);
          btn.textContent = `${feedKey} (${count})`;
        }
      });

      document.getElementById('unread-badge').textContent = totalUnread ? '(' + totalUnread + ' 篇未读)' : '(已全部读完)';
    }

    // 统一用事件监听接管展开与收起，避免内联 ontoggle 抢跑隐藏
    document.querySelectorAll('.post details').forEach(d => {
      // 去掉原本内联的 ontoggle 属性防止冲突
      d.removeAttribute('ontoggle');
      
      d.addEventListener('toggle', () => {
        const postEl = d.closest('.post');
        if (d.open) {
          activeOpenPost = postEl;
          setRead(postEl.dataset.url, true);
        } else {
          if (activeOpenPost === postEl) activeOpenPost = null;
          renderState();
        }
      });
    });

    renderState();
  </script>

</body>
</html>`;

  fs.writeFileSync('./public/index.html', page);
}

main();
