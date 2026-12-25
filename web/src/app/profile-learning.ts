import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import type { AnswerTone, IdentityProfile } from './models';

export type LearnedKey = 'tone'|'questions'|'document';
export interface LearningSettings {
  mode:'auto'|'suggest'|'off';
  limit:number; threshold:number; saveTexts:boolean; timing:boolean; margin:number;
  tone:AnswerTone|'auto'; document:'auto'|'cv'|'cover_letter'|'email'; questions:'auto'|'on'|'off';
}
export interface LearningEntry {id:string; at:string; kind:string; value:string; text?:string; hasText?:boolean}
export interface Timing {
  connection:string; runtime:string; distribution?:string; model:string; document:string; reasoning:string; node:string;
  samples:number[]; median?:number; timeoutFloor?:number; limit:number; maximum:number;
}
export interface LearningData {settings:LearningSettings; entries:LearningEntry[]; timings?:Timing[]}

export function recommendation(data:LearningData,key:LearnedKey) {
  const values = data.entries.filter(e=>e.kind === key);
  const counts = new Map<string,number>();
  for (const e of values) counts.set(e.value,(counts.get(e.value) ?? 0)+1);
  const ranking = [...counts].sort((a,b)=>b[1]-a[1]);
  const count = ranking[0]?.[1] ?? 0;
  const winner = count >= data.settings.threshold && count*2 > values.length ? ranking[0]?.[0] : undefined;
  const fixed = data.settings[key] !== 'auto' ? data.settings[key] : undefined;
  const selected = fixed ?? (data.settings.mode === 'auto' ? winner : undefined);
  return {ranking,count,total:values.length,winner,fixed,selected};
}

@Injectable({providedIn:'root'})
export class ProfileLearning {
  private readonly api = inject(ApiService);
  private queue = Promise.resolve();
  private version = 0;
  private details = false;
  readonly data = signal<LearningData | undefined>(undefined);
  readonly error = signal('');
  readonly identity = signal<IdentityProfile | undefined>(undefined);
  onDefaults?: () => void;

  activate(identity?:IdentityProfile) {
    if (identity?.id === this.identity()?.id && identity?.mode === this.identity()?.mode) return;
    this.version++;
    this.identity.set(identity);
    this.data.set(undefined);
    this.error.set('');
    this.onDefaults?.();
    if (identity?.mode === 'real') this.request(undefined,true);
  }

  inspect(show:boolean) {
    this.details = show;
    if (show) this.request();
    else this.data.update(current => current && ({settings:current.settings,
      entries:current.entries.map(({text,...e})=>({...e,hasText:!!text || e.hasText}))}));
  }

  value(key:LearnedKey) {
    const data = this.data();
    return data && recommendation(data,key).selected;
  }

  record(kind:string,value:string) {
    if (this.data()?.settings.mode !== 'off') this.request({action:'record',event:{kind,value}});
  }

  text(value:string,text:string) {
    const settings = this.data()?.settings;
    if (!text.trim() || !settings || settings.mode === 'off') return;
    if (!settings.saveTexts) { this.request({action:'record',event:{kind:'text',value}}); return; }
    this.request({action:'record',event:{kind:'text',value,text:text.trim()}});
  }

  change(changes:Partial<LearningSettings>) { this.request({action:'settings',changes},true); }
  clear(scope:'texts'|'history'|'settings') { this.request({action:'clear',scope},true); }
  remove(id:string) { this.request({action:'remove',id},true); }

  private request(change?:unknown,apply=false) {
    const identity = this.identity();
    if (identity?.mode !== 'real') return;
    const version = this.version;
    this.queue = this.queue.then(async () => {
      if (version !== this.version) return;
      const details = this.details;
      const data = await firstValueFrom(this.api.learning(identity.id,details,change));
      if (version !== this.version) return;
      this.error.set('');
      this.data.set(data);
      if (details && !this.details) this.inspect(false);
      if (apply) this.onDefaults?.();
    }).catch(() => {
      if (version === this.version) this.error.set('Profilanalyse konnte nicht aktualisiert werden. Deine Bewerbung bleibt bearbeitbar.');
    });
  }
}
