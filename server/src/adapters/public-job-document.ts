import { lookup } from 'node:dns/promises';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export const jobFileLimit=8*1024*1024;
export const importIssue=(message:string)=>Object.assign(new Error(message),{statusCode:422});

export function publicJobLink(value:string) {
  let link:URL;
  try { link=new URL(value); }
  catch { throw importIssue('Bitte gib einen vollständigen Link mit https:// oder http:// ein.'); }
  const host=link.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'');
  if (!['https:','http:'].includes(link.protocol) || link.port || link.username || link.password ||
      link.href.length>4096 || !host.includes('.') || /(?:^|\.)(?:localhost|local|internal|home|lan)$/i.test(host)
      || (isIP(host) && !publicAddress(host))) {
    throw importIssue('Bitte nutze einen öffentlichen Stellenlink ohne Zugangsdaten oder Sonderport.');
  }
  return link;
}

export function publicAddress(address:string) {
  if (!isIP(address)) return false;
  const ip=ipaddr.parse(address);
  return ip.range()==='unicast' && (ip.kind()==='ipv4' || (ip.toByteArray()[0]! & 0xe0)===0x20);
}

async function download(link:URL,signal:AbortSignal) {
  const host=link.hostname.replace(/^\[|\]$/g,'');
  const addresses=await lookup(host,{all:true});
  if (!addresses.length || addresses.some(candidate=>!publicAddress(candidate.address))) {
    throw importIssue('Die Adresse verweist nicht auf eine öffentliche Webseite. Nutze Text oder Datei.');
  }
  const target=addresses.find(item=>item.family===4) ?? addresses[0]!;
  const get=link.protocol==='https:' ? httpsGet : httpGet;
  return new Promise<{redirect:string}|{data:Buffer;type:string}>((resolve,reject)=>{
    const req=get(link,{
      signal,agent:false,family:target.family,
      lookup:(_hostname,_options,done)=>done(null,target.address,target.family),
      headers:{Accept:'text/html, application/xhtml+xml, application/pdf, text/plain','Accept-Encoding':'identity',
        'User-Agent':'JobMatchApply/1.0 (user-requested document import)'}
    },response=>{
      const code=response.statusCode ?? 0;
      if ([301,302,303,307,308].includes(code) && response.headers.location) {
        resolve({redirect:response.headers.location});
        response.destroy();
        return;
      }
      if (code!==200) {
        reject(importIssue('Die Seite antwortet mit HTTP '+code+'. Öffne sie im Browser und kopiere den Anzeigentext.'));
        response.destroy();
        return;
      }
      const chunks:Buffer[]=[];
      let size=0;
      response.on('data',(chunk:Buffer)=>{
        size+=chunk.length;
        if (size>jobFileLimit) {
          reject(importIssue('Die Datei ist größer als 8 MiB. Bitte füge nur den Anzeigentext ein.'));
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on('error',reject);
      response.on('end',()=>resolve({data:Buffer.concat(chunks),type:response.headers['content-type'] ?? ''}));
    });
    req.on('error',reject);
  });
}

export async function fetchJobDocument(value:string) {
  const signal=AbortSignal.timeout(12000);
  const timeout=new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(importIssue(
    'Der Abruf hat länger als 12 Sekunden gedauert. Nutze Text oder Datei.')),{once:true}));
  let link=publicJobLink(value);
  try {
    for (let i=0;i<5;i++) {
      const result=await Promise.race([download(link,signal),timeout]);
      if ('data' in result) return result;
      const next=publicJobLink(new URL(result.redirect,link).href);
      if (link.protocol==='https:' && next.protocol!=='https:') throw importIssue('Die Weiterleitung ist unverschlüsselt. Bitte kopiere den Text.');
      link=next;
    }
    throw importIssue('Zu viele Weiterleitungen. Bitte füge die Anzeige als Text oder Datei ein.');
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error && error.statusCode===422) throw error;
    throw importIssue('Die Seite konnte nicht abgerufen werden. Prüfe den Link oder nutze Text oder Datei.');
  }
}
