import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, breaks: true }).disable('image');
export const noteWidth = 360;
const css = `
.md-card { box-sizing:border-box; background:#fffef9; color:#313343; padding:22px 24px; border:1px solid #dfddea;
  border-top:4px solid #9584ed; border-radius:12px; font:16px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;
  overflow-wrap:anywhere; }
.md-card h1,.md-card h2,.md-card h3,.md-card h4 { line-height:1.35; color:#292542; }
.md-card h1 { font-size:25px; }
.md-card h2 { font-size:21px; }
.md-card h3 { font-size:18px; }
.md-card > * { margin:0 0 10px; }
.md-card > :last-child { margin-bottom:0; }
.md-card ul,.md-card ol { padding-left:22px; }
.md-card blockquote { border-left:3px solid #ada1eb; padding:2px 0 2px 12px; color:#666280; }
.md-card blockquote p { margin:0; }
.md-card code { background:#efedf8; font:14px/1.5 Consolas,monospace; padding:2px; border-radius:4px; }
.md-card pre { background:#efedf8; padding:10px; white-space:pre-wrap; border-radius:6px; }
.md-card a { color:#5844d1; }
.md-card table { border-collapse:collapse; width:100%; table-layout:fixed; }
.md-card th,.md-card td { padding:4px; border:1px solid #dad7ea; }
`;

// 预览和画布共用同一套排版，按固定基准宽度测高，缩放时保留换行。
export function noteCard(source: string) {
  const card = document.createElement('div');
  card.className = 'md-card';
  card.style.width = noteWidth + 'px';
  const style = document.createElement('style');
  style.textContent = css;
  card.innerHTML = md.render(source);
  card.prepend(style);
  for (const a of card.querySelectorAll('a')) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return card;
}

export function noteHeight(card: HTMLElement) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden';
  host.append(card);
  document.body.append(host);
  const height = Math.ceil(card.getBoundingClientRect().height);
  host.remove();
  return height;
}

export function noteImage(source: string) {
  const card = noteCard(source);
  const height = noteHeight(card);
  const html = new XMLSerializer().serializeToString(card);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${noteWidth*2}" height="${height*2}" viewBox="0 0 ${noteWidth} ${height}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  return img;
}
