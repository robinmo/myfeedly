const fs = require('fs');
const https = require('https');
const http = require('http');

// 简单的网络请求工具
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

// 从 XML 中提取每篇文章的 link 和完整 content
function parseFullContent(xml) {
  const map = new Map();
  // 匹配 Atom <entry> 或 RSS <item>
  const entries = xml.match(/<(entry|item)[\s\S]*?<\/\1>/gi) || [];
  for (const entry of entries) {
    const linkMatch = entry.match(/<link[^>]*href=["']([^"']+)["']/i) || entry.match(/<link>([^<]+)<\/link>/i);
    // 提取 <content> 或 <content:encoded>
    const contentMatch = entry.match(/<(content|content:encoded)[^>]*>([\s\S]*?)<\/\1>/i);
    if (linkMatch && contentMatch) {
      const link = linkMatch[1].trim();
      // 清理 CDATA 标签并拼接多段 CDATA（如阮一峰的 Atom 格式）
      let rawHtml = contentMatch[2]
        .replace(/<!\[CDATA\[/g, '')
        .replace(/\]\]>/g, '')
        .trim();
      if (rawHtml.length > 100) {
        map.set(link, rawHtml);
      }
    }
  }
  return map;
}

async function run() {
  const cachePath = './public/cache.json';
  if (!fs.existsSync(cachePath)) {
    console.log('未找到 public/cache.json，跳过全文补全');
    return;
  }

  const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  for (const source of cache.sources || []) {
    try {
      console.log(`正在提取全文: ${source.title} (${source.feedUrl})`);
      const xml = await fetchText(source.feedUrl);
      const fullMap = parseFullContent(xml);
      
      for (const article of source.articles || []) {
        if (fullMap.has(article.link)) {
          article.content = fullMap.get(article.link);
        }
      }
    } catch (err) {
      console.error(`提取失败 ${source.title}:`, err.message);
    }
  }

  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2));
  console.log('全文补全完成！');
}

run();
