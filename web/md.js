'use strict';
// Small Markdown renderer for model answers. Builds DOM nodes only (never innerHTML),
// so model output cannot inject markup. Links and images stay plain text on purpose.
// shortcut: no LaTeX and no nested tables/quotes; add a vetted library if answers need them.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function inline(parent, text) {
  for (const part of text.split(/(`[^`\n]+`|\*\*[^*\n]+(?:\*[^*\n]+)*?\*\*)/)) {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) parent.append(el('code', '', part.slice(1, -1)));
    else if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) inline(parent.appendChild(el('strong')), part.slice(2, -2));
    else if (part) parent.append(part);
  }
  return parent;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const FENCE = /^\s*```\s*([\w+#.-]*)/;
const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;
const isTable = (lines, i) => lines[i].trim().startsWith('|') && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1] || '');
const startsBlock = (lines, i) => FENCE.test(lines[i]) || ITEM.test(lines[i]) || /^(#{1,6}\s|>|\s*(---+|\*\*\*+)\s*$)/.test(lines[i]) || isTable(lines, i);

function renderMarkdown(text) {
  const out = document.createDocumentFragment();
  const lines = text.replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) { i++; continue; }
    if ((m = line.match(FENCE))) {
      const code = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      const box = out.appendChild(el('div', 'code'));
      const head = box.appendChild(el('div', 'code-head'));
      head.append(el('span', '', m[1] || 'код'), el('button', 'copy-code', 'Кодты көшіру'));
      head.lastChild.type = 'button';
      box.appendChild(el('pre')).append(el('code', '', code.join('\n')));
    } else if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      inline(out.appendChild(el(m[1].length < 3 ? 'h3' : 'h4')), m[2]);
      i++;
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      out.append(el('hr'));
      i++;
    } else if (isTable(lines, i)) {
      const table = out.appendChild(el('div', 'table')).appendChild(el('table'));
      const head = table.createTHead().insertRow();
      for (const c of cells(line)) inline(head.appendChild(el('th')), c);
      const body = table.createTBody();
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) {
        const row = body.insertRow();
        for (const c of cells(lines[i])) inline(row.insertCell(), c);
      }
    } else if ((m = line.match(ITEM))) {
      const ordered = !m[2];
      const list = out.appendChild(el(ordered ? 'ol' : 'ul'));
      if (ordered) list.start = Number(m[3]);
      for (; i < lines.length && (m = lines[i].match(ITEM)); i++) {
        const nested = m[1].length >= 2;
        if (!nested && ordered === Boolean(m[2])) break;
        inline(list.appendChild(el('li', nested ? 'sub' : '')), m[4]);
      }
    } else if (line.startsWith('>')) {
      const quote = out.appendChild(el('blockquote'));
      for (; i < lines.length && lines[i].startsWith('>'); i++) {
        inline(quote, lines[i].replace(/^>\s?/, ''));
        quote.append(el('br'));
      }
    } else {
      const p = out.appendChild(el('p'));
      inline(p, line);
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i++) {
        p.append(el('br'));
        inline(p, lines[i]);
      }
    }
  }
  return out;
}
