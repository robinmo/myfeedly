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
      if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode));
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function unescapeXml(str) {
  return str.replace(/<!\[CDATA\[|\]\]>/g, '')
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

    let html = c ? unescapeXml(c[2]) : (s ? unescapeXml(s[2]) : '');
    html = html.replace(/src=["'](?:\.\.\/)+([^"']+)["']/gi, 'src="' + origin + '/$1"')
               .replace(/src=["']\/([^"']+)["']/gi, 'src="' + origin + '/$1"');

    list.push({
      title: unescapeXml(t[1]).replace(/<[^>]+>/g, ''),
      link: unescapeXml(l[1]),
      date: d ? new Date(unescapeXml(d[2])).toISOString() : new Date().toISOString(),
      snippet: html.replace(/<[^>]+>/g, '').slice(0, 120) + '...',
      html,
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
    try { posts = posts.concat(extractEntries(await fetchUrl(u), u)); }
    catch (e) { console.error('Skip:', u, e.message); }
  }

  posts.sort((a, b) => new Date(b.date) - new Date(a.date));
  if (!fs.existsSync('./public')) fs.mkdirSync('./public');
  const feeds = [...new Set(posts.map(p => p.feedName))];
  const dataJson = JSON.stringify({ posts, feeds }).replace(/</g, '\\u003c');

  const html = `<!DOCTYPE html>
<html lang="zh-CN" class="dark">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RSS 阅读器</title>
<style>
:root{--g:#2bb24c;--bg:#ffffff;--card:#fafbfc;--tag:#f6f8fa;--txt:#24292f;--sub:#57606a;--m:#8c959f;--l:#e1e4e8;--code:#f0f2f5}
html.dark{--g:#34c759;--bg:#121212;--card:#1c1c1e;--tag:#242426;--txt:#e4e6eb;--sub:#a1a6b0;--m:#6e737d;--l:#2c2c2e;--code:#2c2c2e}
body{font-family:-apple-system,sans-serif;max-width:840px;margin:0 auto;padding:20px 16px 60px;background:var(--bg);color:var(--txt);line-height:1.75;transition:background .2s,color .2s}
header{border-bottom:2px solid var(--g);padding-bottom:12px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px}
header h1{margin:0;font-size:20px}
.btn{padding:5px 11px;border-radius:6px;font-size:13px;border:1px solid var(--l);background:var(--tag);color:var(--txt);cursor:pointer}
.btn.on{background:var(--g);color:#fff;border-color:var(--g)}
#tags{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid var(--l)}
.tag{padding:4px 11px;border-radius:15px;font-size:13px;background:var(--tag);color:var(--sub);border:1px solid var(--l);cursor:pointer}
.tag.active{background:var(--g);color:#fff;border-color:var(--g)}
.post{border-bottom:1px solid var(--l);padding:15px 0}
summary{list-style:none;cursor:pointer}summary::-webkit-details-marker{display:none}
.info{font-size:13px;color:var(--m);margin-bottom:4px}
.title{font-size:18px;font-weight:600;margin:0 0 6px}
.post.read .title{color:var(--m);font-weight:400}
summary:hover .title,details[open] .title{color:var(--g)}
.brief{font-size:14px;color:var(--sub);margin:0}details[open] .brief{display:none}
.body{margin-top:14px;padding:18px;background:var(--card);border:1px solid var(--l);border-radius:8px;overflow-wrap:break-word;color:var(--txt)}
.body a{color:var(--g)}
.body img{max-width:100%!important;height:auto!important;border-radius:6px;opacity:.92}
.body pre,.body code{background:var(--code);padding:2px 6px;border-radius:4px;overflow-x:auto}
.body pre{padding:12px}
.bar{margin-top:18px;padding-top:12px;border-top:1px dashed var(--l);display:flex;justify-content:space-between;font-size:13px}
.bar a,.bar span{color:var(--g);text-decoration:none;cursor:pointer}
</style>
</head>
<body>
<header>
  <h1>我的 RSS 阅读器 <span id="badge" style="font-size:13px;color:var(--g);font-weight:normal"></span></h1>
  <div style="display:flex;gap:6px">
    <button class="btn" id="theme-btn" onclick="toggleTheme()">☀️ 白天</button>
    <button class="btn" id="utog" onclick="onlyUnread=!onlyUnread;render()">只看未读</button>
    <button class="btn" onclick="markAll()">全部已读</button>
  </div>
</header>
<div id="tags"></div>
<main id="list"></main>
<script>
const DATA=${dataJson};
const KEY='rss_read_v1',TKEY='rss_theme_v1';
let readSet=new Set(JSON.parse(localStorage.getItem(KEY)||'[]'));
let isDark=localStorage.getItem(TKEY)!=='light';
let curFeed='ALL',onlyUnread=true,openUrl=null;

function applyTheme(){
  document.documentElement.classList.toggle('dark',isDark);
  document.getElementById('theme-btn').textContent=isDark?'☀️ 白天':'🌙 夜览';
}
function toggleTheme(){isDark=!isDark;localStorage.setItem(TKEY,isDark?'dark':'light');applyTheme();}
applyTheme();

function save(){localStorage.setItem(KEY,JSON.stringify([...readSet]));render();}
function setRead(u,s){s?readSet.add(u):readSet.delete(u);save();}
function markAll(){openUrl=null;document.querySelectorAll('.post').forEach(e=>{if(e.style.display!=='none')readSet.add(e.dataset.u)});save();}

const listEl=document.getElementById('list');
DATA.posts.forEach(p=>{
  const art=document.createElement('article');
  art.className='post';art.dataset.f=p.feedName;art.dataset.u=p.link;
  const det=document.createElement('details');
  det.innerHTML='<summary><div class="info"><strong>'+p.feedName+'</strong> · '+new Date(p.date).toLocaleDateString('zh-CN')+'</div><h2 class="title">'+p.title+'</h2><p class="brief">'+p.snippet+'</p></summary><div class="body">'+p.html+'<div class="bar"><div><span class="cls">↑ 收起</span> · <span class="unr">标为未读</span></div><a href="'+p.link+'" target="_blank">↗ 原文链接</a></div></div>';
  det.querySelector('.cls').onclick=()=>det.removeAttribute('open');
  det.querySelector('.unr').onclick=(e)=>{e.stopPropagation();setRead(p.link,false);det.removeAttribute('open');};
  det.addEventListener('toggle',()=>{
    if(det.open){openUrl=p.link;setRead(p.link,true);}
    else{if(openUrl===p.link)openUrl=null;render();}
  });
  art.appendChild(det);listEl.appendChild(art);
});

function render(){
  document.getElementById('utog').classList.toggle('on',onlyUnread);
  let all=0,unr=0,fAll={},fUnr={};
  document.querySelectorAll('.post').forEach(el=>{
    const u=el.dataset.u,f=el.dataset.f,r=readSet.has(u);
    el.classList.toggle('read',r);
    all++;fAll[f]=(fAll[f]||0)+1;
    if(!r){unr++;fUnr[f]=(fUnr[f]||0)+1;}
    const show=(curFeed==='ALL'||f===curFeed)&&(!onlyUnread||!r||u===openUrl);
    el.style.display=show?'':'none';
  });
  const tagsEl=document.getElementById('tags');tagsEl.innerHTML='';
  ['ALL',...DATA.feeds].forEach(f=>{
    const b=document.createElement('button');
    b.className='tag'+(curFeed===f?' active':'');
    const c=f==='ALL'?(onlyUnread?unr:all):(onlyUnread?(fUnr[f]||0):(fAll[f]||0));
    b.textContent=(f==='ALL'?'全部':f)+' ('+c+')';
    b.onclick=()=>{curFeed=f;render();};
    tagsEl.appendChild(b);
  });
  document.getElementById('badge').textContent=unr?'('+unr+' 篇未读)':'(已全部读完)';
}
render();
</script>
</body>
</html>`;

  fs.writeFileSync('./public/index.html', html);
  console.log('Done:', posts.length);
}
main();
