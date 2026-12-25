import { Parser } from 'htmlparser2';
import { PDFParse } from 'pdf-parse';
import { z } from 'zod';
import { fetchJobDocument, importIssue, jobFileLimit, publicJobLink } from '../adapters/public-job-document.js';
import type { JobPosting } from '../domain/models.js';
import { jobIdentityKey, safeJobId } from './job-normalization.js';

const link=z.string().trim().max(4096);
export const jobInput=z.union([
  z.object({url:link.min(1)}).strict(),
  z.object({text:z.string().trim().min(1).max(200000)}).strict(),
  z.object({fileName:z.string().max(500),base64:z.string().min(1).max(Math.ceil(jobFileLimit/3)*4)}).strict()
]);
export const jobFields=z.object({
  title:z.string().trim().min(1).max(300),
  company:z.string().trim().min(1).max(300),
  location:z.string().trim().max(300).default(''),
  url:link.default(''),
  description:z.string().trim().min(1).max(100000),
  workModel:z.enum(['remote','hybrid','onsite','unknown']).default('unknown'),
  employmentType:z.enum(['full_time','part_time','contract','freelance','internship','unknown']).default('unknown')
}).strict();

const clean=(value:string)=>value.replace(/\r/g,'').replace(/[ \t\u00a0]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
const str=(value:unknown)=>typeof value==='string' ? clean(value) : '';
const record=(value:unknown):Record<string,unknown>=>value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
const first=(value:unknown)=>Array.isArray(value) ? value[0] : value;

function structuredPosting(json:string) {
  try {
    const data:unknown=JSON.parse(json);
    for (const root of [data].flat()) {
      const graph=record(root)['@graph'];
      for (const entry of [root,...(Array.isArray(graph)?graph:[])]) {
        const node=record(entry);
        if ([node['@type']].flat().includes('JobPosting')) return node;
      }
    }
  } catch { return undefined; }
  return undefined;
}

function readHtml(html:string) {
  let depth=0,skip=0,main=0,heading=0,title=0,script=0;
  let all='',primary='',h1='',page='',json='';
  let posting:Record<string,unknown>|undefined;
  const boundary=/^(?:li|div|p|section|article|main|br|h[1-6]|tr|dt|dd)$/;
  const append=(value:string)=>{
    all+=value;
    if (main) primary+=value;
    if (heading) h1+=value;
  };
  new Parser({
    onopentag(name,attrs) {
      depth++;
      if (skip) return;
      if (name==='script' && attrs.type?.toLowerCase()==='application/ld+json') { script=depth; json=''; }
      if (/^(script|style|template|nav|footer|noscript|svg|form|iframe|aside)$/.test(name) ||
          'hidden' in attrs || attrs['aria-hidden']==='true') { skip=depth; return; }
      if (name==='title') title=depth;
      if (!main && (name==='main' || name==='article' || attrs.role==='main')) main=depth;
      if (name==='h1' && !h1.trim()) heading=depth;
      if (boundary.test(name)) append('\n');
    },
    ontext(value) {
      if (script) json+=value;
      else if (title) page+=value;
      else if (!skip) append(value);
    },
    onclosetag(name) {
      if (!skip && boundary.test(name)) append('\n');
      if (script===depth) { posting ??= structuredPosting(json); script=0; }
      if (heading===depth) heading=0;
      if (title===depth) title=0;
      if (main===depth) main=0;
      if (skip===depth) skip=0;
      depth--;
    }
  }).end(html);
  return {posting,title:clean(h1)||clean(page),text:clean(primary)||clean(all)};
}

export function previewJob(raw:string,html=false) {
  const page=html ? readHtml(raw) : undefined;
  const data=page?.posting ?? {};
  const body=str(data['description']);
  const description=(body ? readHtml(body).text : page?.text ?? clean(raw));
  if (description.length<20 || /^(?:just a moment|access denied|enable javascript|bitte aktivieren sie javascript)/i.test(description)) {
    throw importIssue('Keine lesbare Ausschreibung gefunden. Bitte kopiere den Text aus dem Browser oder lade eine Datei hoch.');
  }
  if (description.length>100000) throw importIssue('Die Anzeige enthält zu viel Text. Bitte kopiere nur die Ausschreibung.');
  const company=first(data['hiringOrganization']);
  const place=first(data['jobLocation']);
  const address=record(place)['address'];
  const title=str(data['title']) || page?.title || description.split('\n')[0]!.replace(/^(?:stelle|position|titel)\s*:\s*/i,'');
  const employment=str(first(data['employmentType'])).toLowerCase();
  return {
    title:title.length<=300 ? title : '',
    company:(str(record(company)['name']) || str(company) || description.match(/^(?:firma|arbeitgeber|unternehmen|company)\s*:\s*(.+)$/im)?.[1] || '').slice(0,300),
    location:(str(record(address)['addressLocality']) || str(address) || str(place) || description.match(/^(?:ort|standort|arbeitsort|location)\s*:\s*(.+)$/im)?.[1] || '').slice(0,300),
    description,workModel:data['jobLocationType']==='TELECOMMUTE' ? 'remote' : 'unknown',
    employmentType:employment==='contractor' ? 'contract' : ['full_time','part_time','internship'].includes(employment) ? employment : 'unknown'
  };
}

export async function inspectJob(source:z.infer<typeof jobInput>) {
  if ('text' in source) return previewJob(source.text,/<(?:html|div|p|h1|article|main|section|li|script)\b/i.test(source.text));
  const {data,type}='url' in source ? await fetchJobDocument(source.url) :
    {data:Buffer.from(source.base64,'base64'),type:source.fileName.toLowerCase()};
  if (data.length>jobFileLimit) throw importIssue('Datei zu groß. Bitte maximal 8 MiB hochladen.');
  if (data.subarray(0,5).toString()==='%PDF-') {
    try {
      const pdf=new PDFParse({data,isEvalSupported:false,stopAtErrors:true});
      try { return previewJob((await pdf.getText({pageJoiner:'\n'})).text); }
      finally { await pdf.destroy(); }
    } catch { throw importIssue('Dieses PDF enthält keinen lesbaren Anzeigentext oder ist geschützt. Bitte füge den Text ein.'); }
  }
  if (data.includes(0) || /pdf/i.test(type)) throw importIssue('Bitte verwende eine HTML-, PDF- oder Textdatei.');
  let text:string;
  try { text=new TextDecoder('utf-8',{fatal:true}).decode(data); }
  catch { text=new TextDecoder('windows-1252').decode(data); }
  const html=/\.html?$|^(?:text\/html|application\/xhtml)/i.test(type) || /^\s*<(?:!doctype|html|main|article|section|div|h1|p)\b/i.test(text);
  if (!html && !/\.txt$|^text\/plain/i.test(type)) throw importIssue('Die Quelle liefert keine HTML-, PDF- oder Textdatei.');
  return previewJob(text,html);
}

export function manualJob(fields:z.infer<typeof jobFields>,now:string):JobPosting {
  const {url,...values}=fields;
  const job:JobPosting={...values,sourceId:'manual',id:'',skills:[],fetchedAt:now};
  if (url) job.url=publicJobLink(url).href;
  const key=jobIdentityKey(job);
  if (key.length>400 || encodeURIComponent(key).length>600) throw importIssue('Bitte kürze den Link oder die Angaben zu Titel, Firma und Ort.');
  job.id=safeJobId(job);
  job.sourceReferences=[{sourceId:job.sourceId,externalId:job.id,url:job.url,fetchedAt:now}];
  return job;
}
