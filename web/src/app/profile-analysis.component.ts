import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { answerTones } from './models';
import { ProfileLearning, recommendation, type LearnedKey, type LearningSettings } from './profile-learning';

const names:Record<string,string> = {
  on:'Mit Rückfragen',off:'Ohne Rückfragen',cover_letter:'Anschreiben',cv:'Lebenslauf',email:'E-Mail',
  design:'Design',workflow:'Ablauf',tone:'Antwortstil',document:'Dokumentart',questions:'Rückfragen',
  job:'Stelle',topic:'Anforderung',action:'Aktion',text:'Texteingabe',radius:'Suchradius',
  saved:'Gemerkt',hidden:'Ausgeblendet',neutral:'Zurückgesetzt',applied:'Beworben',excluded:'Firma ausgeschlossen',
  auto:'Standard',add:'Ergänzt',partial:'Teilerfahrung',link:'Beleg zugeordnet',omit:'Weggelassen',brief:'Kurz erwähnt',
  emphasize:'Hervorgehoben',question:'Frage an die Firma',accept:'Vorschlag übernommen',all:'Alle übernommen',reset:'Zurückgesetzt',
  search:'Stellensuche',match:'KI-Abgleich',local:'Lokaler Abgleich',create:'Bewerbung angelegt',finish:'Antworten gesendet',
  compare:'Fassungen kombiniert',revise:'Fassung überarbeitet',confirm:'Angabe bestätigt',reject:'Angabe abgelehnt',
  retry:'Schritt wiederholt',undo:'Formulierung zurückgesetzt',answer:'Abschlussfrage',feedback:'Korrektur zum Abgleich',
  new_block:'Abschnitt neu geschrieben',rewrite_block:'Abschnitt umformuliert',apply_block:'Abschnitt übernommen',
  letter_block:'Eigener Anschreibentext',import:'Lebenslauf importiert',cv_change:'Eigene Lebenslaufangabe',revision:'Änderungswunsch',query:'Suchbegriff',instruction:'Arbeitsauftrag',guided:'Schritt für Schritt',quick:'Direkt',
  alain:'Alain',klar:'Klar',classic:'Klassisch',evidence:'Belege',author:'Entwurf',ats:'ATS-Prüfung',style:'Stilprüfung',finalizer:'Abschluss'
};

@Component({
  selector:'app-profile-analysis',imports:[FormsModule,DatePipe],
  templateUrl:'./profile-analysis.component.html',styleUrl:'./profile-analysis.component.scss'
})
export class ProfileAnalysisComponent implements OnInit,OnDestroy {
  readonly profile = inject(ProfileLearning);
  readonly fields:{key:LearnedKey; values:readonly string[]; fallback:string}[] = [
    {key:'tone',values:answerTones,fallback:'Sachlich'},
    {key:'document',values:['cover_letter','cv','email'],fallback:'cover_letter'},
    {key:'questions',values:['off','on'],fallback:'off'}
  ];
  readonly cards = computed(() => {
    const data = this.profile.data();
    return data ? this.fields.map(field => ({...field,...recommendation(data,field.key)})) : [];
  });
  readonly counts = computed(() => {
    const counts = new Map<string,number>();
    for (const entry of this.profile.data()?.entries ?? []) {
      const title = this.name(entry.kind) + ' · ' + this.name(entry.value) + (entry.kind === 'radius' ? ' km' : '');
      counts.set(title,(counts.get(title) ?? 0)+1);
    }
    return [...counts].sort((a,b)=>b[1]-a[1]);
  });
  readonly texts = computed(() => this.profile.data()?.entries.filter(e => !!e.text) ?? []);
  readonly timings = computed(() => {
    const groups = new Map<string, NonNullable<ReturnType<typeof this.profile.data>>['timings']>();
    for (const row of this.profile.data()?.timings ?? []) {
      const title = [row.connection,row.model,row.reasoning && row.reasoning !== 'default' ? 'Denkmodus ' + row.reasoning : undefined,row.runtime,row.distribution,this.name(row.document)].filter(Boolean).join(' · ');
      const group = groups.get(title) ?? [];
      group.push(row);
      groups.set(title,group);
    }
    return [...groups];
  });
  shown = 12;
  copied = '';
  clearing = '';
  ngOnInit() { this.profile.inspect(true); }
  ngOnDestroy() { this.profile.inspect(false); }
  name(value:string) { return names[value] ?? value; }
  seconds(ms:number) { return (ms/1000).toLocaleString('de-DE',{maximumFractionDigits:2}) + ' s'; }
  set(key:keyof LearningSettings,value:string|boolean|number) { this.profile.change({[key]:value}); }
  async copy(text:string,id:string) {
    try { await navigator.clipboard.writeText(text); this.copied = id; }
    catch { this.copied = 'failed'; }
  }
}
