import { Parser } from 'htmlparser2';
import { caseSchema, parseDocumentContent } from './application-document-content.js';

export function documentVariantText(html: string): string {
  const parts: string[] = [];
  let depth = 0;
  let hidden = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (!depth && name !== 'article') return;
      depth++;
      if (hidden || ['style', 'script', 'footer'].includes(name) || attrs.class === 'sender') hidden++;
      if (!hidden && name === 'br') parts.push('\n');
    },
    ontext(text) { if (depth && !hidden) parts.push(text); },
    onclosetag(name) {
      if (!depth) return;
      if (hidden) hidden--;
      else if (!['span', 'strong', 'em', 'code'].includes(name)) parts.push('\n');
      depth--;
    },
  });
  parser.write(html);
  parser.end();
  const text = parts.join('').replace(/\n{3,}/g, '\n\n').trim();
  if (!text || text.length > 60000) throw Object.assign(new Error('Diese Fassung hat keinen verwendbaren Text oder ist für den Vergleich zu lang.'), { statusCode: 409 });
  return text;
}

const MAX_PACKAGE_FIELD_LENGTH = 200_000;
const HASH = /^[a-f0-9]{64}$/;
const EVIDENCE_ANNOTATION = /<!--\s*evidence:[\s\S]*?-->/gi;
const HTML_FENCE = /^\s*```html\s*([\s\S]*?)\s*```\s*$/i;
const ALLOWED_TAGS = new Set([
  'article', 'aside', 'blockquote', 'br', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'footer', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'small', 'span', 'strong',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);
const VOID_TAGS = new Set(['br', 'hr']);
const BLOCKED_CONTENT_TAGS = new Set([
  'audio', 'base', 'button', 'canvas', 'embed', 'form', 'iframe', 'img', 'input', 'link', 'math', 'meta',
  'noscript', 'object', 'option', 'script', 'select', 'source', 'style', 'svg', 'template', 'textarea', 'video',
]);

export interface ApplicationPipelinePackage {
  annotatedContent: string;
  iterationManifest: string;
}

export interface ApplicationPipelineHtmlContext {
  artifactSha256: string;
  identityMode: 'real' | 'incognito';
  artifactLifecycle: 'proposed' | 'approved' | 'used' | 'rejected';
}

export interface ApplicationFinalHtmlContext {
  restore?: (text: string) => string;
  identityMode: 'real' | 'incognito';
}

/**
 * Reads the closed JSON contract emitted by legacy workflow 1.0 runs. Current
 * workflow 1.1 runs use normalizeApplicationFinalHtml instead.
 */
export function parseApplicationPipelinePackage(content: string): ApplicationPipelinePackage {
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { throw new Error('application_pipeline_package_json_invalid'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('application_pipeline_package_contract_invalid');
  }
  const value = parsed as Record<string, unknown>;
  if (Object.keys(value).length !== 2
    || !Object.hasOwn(value, 'annotatedContent') || !Object.hasOwn(value, 'iterationManifest')
    || typeof value.annotatedContent !== 'string' || !value.annotatedContent.trim()
    || value.annotatedContent.length > MAX_PACKAGE_FIELD_LENGTH
    || typeof value.iterationManifest !== 'string' || !value.iterationManifest.trim()
    || value.iterationManifest.length > MAX_PACKAGE_FIELD_LENGTH) {
    throw new Error('application_pipeline_package_contract_invalid');
  }
  return { annotatedContent: value.annotatedContent, iterationManifest: value.iterationManifest };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

function normalizedContentTag(name: string): string {
  return name === 'header' || name === 'footer' || name === 'aside' ? 'div' : name;
}

function safeAttributes(name: string, attributes: Record<string, string>): string {
  if (name === 'header' || name === 'footer' || name === 'aside') return ` class="content-${name}"`;
  const values: string[] = [];
  if (name === 'td' || name === 'th') {
    for (const attribute of ['colspan', 'rowspan'] as const) {
      const value = attributes[attribute];
      if (value && /^(?:[1-9]|1[0-9]|20)$/.test(value)) values.push(`${attribute}="${value}"`);
    }
  }
  if (name === 'th' && ['row', 'col', 'rowgroup', 'colgroup'].includes(attributes.scope ?? '')) {
    values.push(`scope="${attributes.scope}"`);
  }
  return values.length ? ` ${values.join(' ')}` : '';
}

/**
 * Turns the fifth agent's complete HTML document into the immutable,
 * script-free page that is stored and displayed. Model-controlled scripts,
 * styles, navigation, forms and remote resources never survive this boundary.
 */
export function normalizeApplicationFinalHtml(input: string, context: ApplicationFinalHtmlContext): string {
  if (input.length > MAX_PACKAGE_FIELD_LENGTH) throw new Error('application_final_html_too_large');
  const fenced = HTML_FENCE.exec(input);
  const source = (fenced?.[1] ?? input).trim();
  if (!/^<!doctype\s+html(?:\s[^>]*)?>/i.test(source)
    || !/<html(?:\s[^>]*)?>/i.test(source) || !/<body(?:\s[^>]*)?>/i.test(source)) {
    throw new Error('application_final_html_document_required');
  }

  const body: string[] = [];
  const openTags: string[] = [];
  let inBody = false;
  let inTitle = false;
  let blockedDepth = 0;
  let title = '';
  let visibleText = '';
  let closedSpanBoundary = false;
  let parseFailure: Error | undefined;
  const closeThrough = (name: string) => {
    const index = openTags.lastIndexOf(name);
    if (index < 0) return;
    while (openTags.length > index) body.push(`</${openTags.pop()!}>`);
  };
  const parser = new Parser({
    onopentag(name, attributes) {
      if (blockedDepth > 0) { blockedDepth += 1; return; }
      if (name === 'title' && !inBody) { inTitle = true; return; }
      if (name === 'body') { inBody = true; closedSpanBoundary = false; return; }
      if (!inBody) return;
      if (BLOCKED_CONTENT_TAGS.has(name)) { blockedDepth = 1; closedSpanBoundary = false; return; }
      if (!ALLOWED_TAGS.has(name)) return;
      closedSpanBoundary = false;
      const safeName = normalizedContentTag(name);
      body.push(`<${safeName}${safeAttributes(name, attributes)}>`);
      if (!VOID_TAGS.has(safeName)) openTags.push(safeName);
    },
    ontext(text) {
      if (context.restore && context.identityMode === 'real' && (inTitle || inBody)) text = context.restore(text);
      if (inTitle) title += text;
      if (!inBody || blockedDepth > 0) return;
      if (closedSpanBoundary && text && !/^\s/u.test(text) && /^[\p{L}\p{N}]/u.test(text)) {
        body.push(' ');
        visibleText += ' ';
      }
      closedSpanBoundary = false;
      body.push(escapeHtml(text));
      visibleText += text;
    },
    onclosetag(name) {
      if (blockedDepth > 0) { blockedDepth -= 1; return; }
      if (name === 'title') { inTitle = false; return; }
      if (name === 'body') {
        while (openTags.length) body.push(`</${openTags.pop()!}>`);
        inBody = false;
        return;
      }
      if (inBody && ALLOWED_TAGS.has(name) && !VOID_TAGS.has(name)) {
        const safeName = normalizedContentTag(name);
        closeThrough(safeName);
        closedSpanBoundary = safeName === 'span';
      }
    },
    onerror(error) { parseFailure = error; },
  }, { decodeEntities: true, lowerCaseAttributeNames: true, lowerCaseTags: true, recognizeSelfClosing: true });
  parser.end(source);
  if (parseFailure || !visibleText.trim()) throw new Error('application_final_html_content_invalid');

  return wrapDocument(title, body, context);
}

export function renderApplicationContent(input: string, context: ApplicationFinalHtmlContext, application: unknown): string {
  if (!/^\s*(?:```(?:json)?\s*)?\{/i.test(input)) return normalizeApplicationFinalHtml(input, context);
  const content = parseDocumentContent(input);
  const data = caseSchema.safeParse(application).data;
  const person = data?.identity;
  if (person && person.mode !== context.identityMode) throw new Error('application_identity_mismatch');
  const real = context.identityMode === 'real';
  const restore = (text: string) => real && context.restore ? context.restore(text) : text;
  const field = (text: string) => escapeHtml(restore(text)).replace(/\r?\n/g, '<br>');
  const body: string[] = [];
  if (real && person && data?.documentType !== 'email') {
    const contact = [person.location, person.email, person.phone, person.linkedin].filter(Boolean).map(escapeHtml).join(' · ');
    body.push(`<header class="sender"><strong>${escapeHtml(person.fullName)}</strong><div>${contact}</div></header>`);
  }
  body.push(`<h1>${field(content.title)}</h1>`);
  for (const section of content.sections) {
    body.push('<section>');
    if (section.heading) body.push(`<h2>${field(section.heading)}</h2>`);
    for (const p of section.paragraphs) body.push(`<p>${field(p)}</p>`);
    if (section.bullets.length) body.push('<ul>', ...section.bullets.map(item => `<li>${field(item)}</li>`), '</ul>');
    body.push('</section>');
  }
  if (real && person?.fullName && data?.documentType !== 'cv') body.push(`<footer>${escapeHtml(person.fullName)}</footer>`);
  return wrapDocument(restore(content.title), body, context);
}

function wrapDocument(title: string, body: string[], context: ApplicationFinalHtmlContext): string {
  const safeTitle = title.trim().slice(0, 160) || 'Finale Bewerbungsfassung';
  const previewNote = context.identityMode === 'incognito'
    ? '<div class="preview-note">Inkognito-Vorschau – nicht als echte Bewerbung verwenden.</div>'
    : '';
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(safeTitle)}</title>
  <style>
    :root{color-scheme:light;font-family:Arial,Helvetica,sans-serif;color:#17213a;background:#eef1f6}
    *{box-sizing:border-box}body{margin:0;padding:24px}.document-shell{max-width:900px;margin:auto;background:#fff;border:1px solid #dfe3ea;border-radius:14px;box-shadow:0 14px 40px #17213a16;overflow:hidden}
    .sender{margin-bottom:26px;padding-bottom:15px;border-bottom:2px solid #6855e7;font-size:13px;line-height:1.6;overflow-wrap:anywhere}.sender strong{font-size:20px}.agent-document h1,.agent-document h2{break-after:avoid}.agent-document p,.agent-document li{orphans:3;widows:3}
    .agent-document{padding:34px 38px 42px}.agent-document h1{margin:0 0 24px;font-size:30px;line-height:1.15}.agent-document h2{margin:28px 0 10px;padding-bottom:6px;border-bottom:2px solid #6855e7;font-size:18px}.agent-document h3,.agent-document article>.content-header{margin:20px 0 8px;font-size:15px;font-weight:700}.agent-document article>.content-header span{margin-right:.35em}.agent-document p,.agent-document li,.agent-document dd,.agent-document dt,.agent-document td,.agent-document th{font-size:14px;line-height:1.65}.agent-document ul,.agent-document ol{padding-left:24px}.agent-document li+li{margin-top:6px}.agent-document pre,.agent-document code{border-radius:4px;background:#f1f3f7;font-family:Consolas,monospace}.agent-document code{padding:2px 5px;font-size:.92em}.agent-document pre{padding:12px;white-space:pre-wrap}.agent-document table{width:100%;border-collapse:collapse}.agent-document th,.agent-document td{padding:8px;border:1px solid #dfe3ea;text-align:left}
    .preview-note{padding:9px 16px;border-top:1px solid #e6e9ef;background:#fafbfc;color:#667085;font-size:10px;text-align:center}
    @media(max-width:600px){body{padding:0}.document-shell{border:0;border-radius:0}.agent-document{padding:25px 20px}.agent-document h1{font-size:25px}}
    @media print{body{padding:0;background:#fff}.document-shell{border:0;box-shadow:none}.preview-note{display:none}}
  </style>
</head>
<body data-result="final-agent-html" data-identity-mode="${context.identityMode}">
  <div class="document-shell">
    <article class="agent-document">${body.join('')}</article>
    ${previewNote}
  </div>
</body>
</html>`;
}

function inlineMarkdown(value: string): string {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function documentHtml(content: string): { title: string; body: string } {
  const lines = content.replace(EVIDENCE_ANNOTATION, '').replace(/\r/g, '').split('\n');
  const blocks: string[] = [];
  let list: 'ul' | 'ol' | undefined;
  let title = 'Finale Bewerbungsfassung';

  const closeList = () => {
    if (!list) return;
    blocks.push(`</${list}>`);
    list = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) { closeList(); continue; }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1]!.length;
      const text = heading[2]!.trim();
      if (level === 1 && title === 'Finale Bewerbungsfassung') title = text.replace(/[*`]/g, '');
      blocks.push(`<h${level}>${inlineMarkdown(text)}</h${level}>`);
      continue;
    }
    const unordered = /^[-*+]\s+(.+)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      const nextList = unordered ? 'ul' : 'ol';
      if (list !== nextList) { closeList(); list = nextList; blocks.push(`<${list}>`); }
      blocks.push(`<li>${inlineMarkdown((unordered ?? ordered)![1]!)}</li>`);
      continue;
    }
    closeList();
    if (/^([-*_])\1{2,}$/.test(line)) blocks.push('<hr>');
    else blocks.push(`<p>${inlineMarkdown(line.replace(/^>\s?/, ''))}</p>`);
  }
  closeList();
  return { title, body: blocks.join('\n') };
}

/**
 * Produces a complete, script-free HTML page for the fifth agent's final
 * document. All model text is escaped before the small Markdown subset is
 * projected into controlled markup.
 */
export function renderApplicationPipelinePackageHtml(
  value: ApplicationPipelinePackage,
  context: ApplicationPipelineHtmlContext,
): string {
  if (!HASH.test(context.artifactSha256)) throw new Error('application_result_html_hash_invalid');
  const document = documentHtml(value.annotatedContent);
  const previewNote = context.identityMode === 'incognito'
    ? '<div class="preview-note">Inkognito-Vorschau – nicht als echte Bewerbung verwenden.</div>'
    : '';
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(document.title)}</title>
  <style>
    :root{color-scheme:light;font-family:Arial,Helvetica,sans-serif;color:#17213a;background:#eef1f6}
    *{box-sizing:border-box}body{margin:0;padding:24px}main{max-width:850px;margin:auto;background:#fff;border:1px solid #dfe3ea;border-radius:14px;box-shadow:0 14px 40px #17213a16;overflow:hidden}
    article{padding:30px 34px 38px}h1{margin:0 0 24px;color:#17213a;font-size:30px;line-height:1.15}h2{margin:28px 0 10px;padding-bottom:6px;border-bottom:2px solid #6855e7;color:#29334a;font-size:18px}h3{margin:20px 0 8px;font-size:15px}p,li{font-size:14px;line-height:1.65}p{white-space:pre-wrap}ul,ol{padding-left:24px}li+li{margin-top:6px}code{padding:2px 5px;border-radius:4px;background:#f1f3f7;font-family:Consolas,monospace;font-size:.92em}hr{border:0;border-top:1px solid #dfe3ea;margin:24px 0}
    .preview-note{padding:9px 16px;border-top:1px solid #e6e9ef;background:#fafbfc;color:#667085;font-size:10px;text-align:center}
    @media(max-width:600px){body{padding:0}main{border:0;border-radius:0}article{padding:24px 20px}h1{font-size:25px}}
    @media print{body{padding:0;background:#fff}main{border:0;box-shadow:none}.preview-note{display:none}}
  </style>
</head>
<body data-result="final-agent-html" data-identity-mode="${context.identityMode}">
  <main>
    <article>${document.body}</article>
    ${previewNote}
  </main>
</body>
</html>`;
}
