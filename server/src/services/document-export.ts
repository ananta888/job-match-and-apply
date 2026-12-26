import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { Parser } from 'htmlparser2';
import { Document, Packer, Paragraph } from 'docx';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

export type ExportFormat = 'docx' | 'pdf';
export interface ExportQuality { valid: boolean; pages?: number; extractedCharacters: number; warnings: string[] }

function assertFinal(content: string): void {
  if (/<!--\s*evidence:/i.test(content)) throw Object.assign(new Error('Finaler Export enthält interne Evidence-Annotationen.'), { statusCode: 409 });
}

export async function exportDocument(content: string, format: ExportFormat): Promise<{ mimeType: string; extension: string; data: Buffer }> {
  assertFinal(content);
  if (format === 'docx') {
    const document = new Document({
      creator: 'Job Match & Apply', title: 'Bewerbungsdokument', description: 'Lokal erzeugtes Bewerbungsdokument',
      sections: [{ children: content.split(/\r?\n/).map((line) => new Paragraph({ text: line })) }]
    });
    return { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: 'docx', data: await Packer.toBuffer(document) };
  }
  const pdf = new PDFDocument({ autoFirstPage: true, info: { Title: 'Bewerbungsdokument', Author: 'Job Match & Apply', Creator: 'Job Match & Apply' } });
  const chunks: Buffer[] = [];
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
  const completed = new Promise<Buffer>((resolve, reject) => { pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
  pdf.font('Helvetica').fontSize(11).text(content, { lineGap: 4 });
  pdf.end();
  return { mimeType: 'application/pdf', extension: 'pdf', data: await completed };
}

function documentParts(html:string) {
  const parts:{kind:string;text:string}[]=[];
  let depth=0,article=0;
  let kind='',value='';
  const flush=()=>{
    if (value.trim()) parts.push({kind,text:value.trim()});
    value='';
  };
  const boundaries=new Set(['header','footer','div','section','p','li','dt','dd','blockquote','h1','h2','h3','h4','h5','h6','tr','pre']);
  const tags:string[]=[];
  const parser=new Parser({
    onopentag(name,attrs) {
      depth++;
      if (name==='article' && attrs.class==='agent-document') article=depth;
      if (!article) return;
      if (name==='br') value+='\n';
      if (name==='td' || name==='th') value+='  ';
      if (boundaries.has(name)) {
        flush();
        tags.push(name);
        kind=tags[0]==='header' ? (name==='header' ? 'sender' : 'contact') : name;
      }
    },
    ontext(text) { if (article) value+=text; },
    onclosetag(name) {
      if (article && boundaries.has(name)) {
        flush();
        tags.pop();
        kind=tags.at(-1) ?? '';
      }
      if (article===depth) { flush(); article=0; }
      depth--;
    }
  });
  parser.end(html);
  if (!parts.length) throw Object.assign(new Error('Dieses Dokument enthält keinen lesbaren Text.'),{statusCode:409});
  return parts;
}

export async function exportDocumentPdf(html:string,title:string):Promise<Buffer> {
  assertFinal(html);
  const parts=documentParts(html);
  const [regular,bold]=[
    ['C:/Windows/Fonts/arial.ttf','C:/Windows/Fonts/arialbd.ttf'],
    ['/System/Library/Fonts/Supplemental/Arial.ttf','/System/Library/Fonts/Supplemental/Arial Bold.ttf'],
    ...['liberation2','liberation'].map(dir=>['Regular','Bold'].map(style=>'/usr/share/fonts/truetype/'+dir+'/LiberationSans-'+style+'.ttf')),
    ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']
  ].find(pair=>pair.every(file=>existsSync(file))) ?? ['Helvetica','Helvetica-Bold'];
  const pdf=new PDFDocument({size:'A4',margin:52,info:{Title:title}});
  const chunks:Buffer[]=[];
  pdf.on('data',(chunk:Buffer)=>chunks.push(chunk));
  const result=new Promise<Buffer>((resolve,reject)=>{
    pdf.on('end',()=>resolve(Buffer.concat(chunks)));
    pdf.on('error',reject);
  });
  for (const [i,{kind,text}] of parts.entries()) {
    const heading=/^h[1-6]$/.test(kind);
    const size=kind==='h1' ? 19 : kind==='sender' ? 15 : heading ? 13 : kind==='contact' ? 9.5 : 11;
    const label=kind==='li' ? '•  '+text : text;
    pdf.font(heading || kind==='sender' ? bold! : regular!).fontSize(size).fillColor('#17213a');
    const height=pdf.heightOfString(label,{lineGap:3});
    const remaining=pdf.page.height-pdf.page.margins.bottom-pdf.y;
    const reserve=heading ? 45 : parts[i+1]?.kind==='footer' ? 30 : 0;
    if (remaining<Math.min(75,height)+reserve && pdf.y>pdf.page.margins.top) pdf.addPage();
    pdf.text(label,{lineGap:3});
    if (kind==='contact' || (kind==='sender' && parts[i+1]?.kind!=='contact')) {
      const y=pdf.y+7;
      pdf.moveTo(52,y).lineTo(pdf.page.width-52,y).lineWidth(1.5).stroke('#6855e7');
      pdf.y=y+18;
    } else pdf.moveDown(kind==='sender' || kind==='li' ? .2 : .72);
  }
  pdf.end();
  return result;
}

export async function validateExport(data: Buffer, format: ExportFormat): Promise<ExportQuality> {
  if (format === 'docx') {
    if (data.subarray(0, 2).toString() !== 'PK') return { valid: false, extractedCharacters: 0, warnings: ['DOCX-Signatur fehlt.'] };
    const result = await mammoth.extractRawText({ buffer: data });
    const characters = result.value.trim().length;
    const warnings = result.messages.map((item) => item.message);
    if (characters === 0) warnings.push('Export enthält keinen lesbaren Text.');
    return { valid: characters > 0, extractedCharacters: characters, warnings };
  }
  if (data.subarray(0, 4).toString() !== '%PDF') return { valid: false, pages: 0, extractedCharacters: 0, warnings: ['PDF-Signatur fehlt.'] };
  const parser = new PDFParse({ data, isEvalSupported: false, stopAtErrors: true });
  try {
    const extracted = await parser.getText({ pageJoiner: '\n---PAGE---\n' });
    const warnings: string[] = [];
    for (let page = 1; page <= extracted.total; page += 1) {
      if (extracted.getPageText(page).trim().length === 0) warnings.push(`Leere Seite ${page}.`);
    }
    if (extracted.text.trim().length === 0) warnings.push('Export enthält keinen lesbaren Text.');
    return { valid: warnings.length === 0, pages: extracted.total, extractedCharacters: extracted.text.trim().length, warnings };
  } finally { await parser.destroy(); }
}
