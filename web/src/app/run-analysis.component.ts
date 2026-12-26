import { Component, inject, Input, OnDestroy, OnChanges, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import type { RunSummary } from './models';

const names: Record<string,string> = {
  'letter-block': 'Anschreiben · einzelner Abschnitt', 'cv-block': 'Lebenslauf · einzelner Abschnitt', 'finalizer-answers': 'Antworten zum Abschluss', needs_input: 'Wartet auf Antworten',
  'application-topic-groups': 'KI-Abgleich', 'local-matching': 'Lokale Voranalyse', 'job-search': 'Jobsuche',
  'connection-test': 'Modelltest', 'search-test': 'Suchtest', 'cv-ai-structuring': 'Lebenslauf strukturieren',
  'evidence-application-package': 'Bewerbung', 'guided-job-analysis': 'Stellenanalyse', 'agent': 'Agent',
  'employer-response-triage': 'Firmenantwort', 'application-next-actions': 'Nächste Schritte',
  author: 'Entwurf', finalizer: 'Abschluss', evidence_reviewer: 'Belegprüfung', ats_reviewer: 'ATS-Prüfung',
  recruiter_style_reviewer: 'Stilprüfung', succeeded: 'Erfolgreich', running: 'Läuft', failed: 'Fehler',
  timed_out: 'Zeitüberschreitung', cancelled: 'Abgebrochen', partial: 'Teilweise erfolgreich',
  vacancy:'Stellenanzeige und Portal-Schlagwörter', topics:'Deterministische Voranalyse · ohne KI',
  cv:'Zusammengehörige Lebenslaufangaben', claims:'Freigegebene Profilaussagen', feedback:'Dein Hinweis',
  previous:'Vorheriger KI-Abgleich', corrections:'Deine Korrekturen', documentType:'Dokumenttyp',
  topicSource:'Herkunft der Voranalyse', job:'Stelle', application_case:'Bewerbungsfall',
  candidate_evidence:'Freigegebene Profilbelege', application_pipeline_analysis:'Stellenabgleich',
  style_profile:'Schreibstil', evidence_matrix:'Belegprüfung', annotated_draft:'Entwurf', ats_review:'ATS-Prüfung',
  tone:'Antwortstil', answer_draft:'Antwortvorschlag', draft:'Bisheriger Wortlaut', question:'Rückfrage', topic:'Anforderung', title:'Stellentitel',
  style_review:'Stilprüfung', comparison_drafts:'Ausgewählte Dokumentfassungen',
};

function block(title: string, value: unknown) {
  const count = Array.isArray(value) ? ' (' + value.length + ')' : '';
  return { title:(names[title] ?? title) + count, text:typeof value === 'string' ? value : JSON.stringify(value,null,2) };
}

export function inputBlocks(text: string) {
  const blocks = [];
  const cv = [...text.matchAll(/BEGIN_UNTRUSTED_CV_(LINE_MANIFEST|LAYOUT_BLOCKS)\n([\s\S]*?)\nEND_UNTRUSTED_CV_\1/g)];
  if (cv.length) {
    blocks.push(block('Arbeitsauftrag und Dokumentreferenz', text.slice(0, cv[0]!.index).trim()));
    for (const part of cv) {
      let value: unknown;
      try { value = JSON.parse(part[2]!); } catch { value = part[2]; }
      blocks.push(block(part[1] === 'LINE_MANIFEST' ? 'Lebenslauf · Textzeilen' : 'Lebenslauf · Layoutblöcke', value));
    }
    return blocks;
  }
  const parts = [...text.matchAll(/<input reference="([a-z0-9_-]+)">\n([\s\S]*?)\n<\/input>/g)];
  if (parts.length) {
    blocks.push(block('Arbeitsauftrag', text.slice(0,parts[0]!.index).trim()));
    for (const part of parts) {
      let value: unknown;
      try { value = JSON.parse(part[2]!); } catch { value = part[2]; }
      blocks.push(block(part[1]!, value));
    }
    return blocks;
  }
  const start = text.trimStart().startsWith('{') ? 0 : text.lastIndexOf('\n{') + 1;
  try {
    const data = JSON.parse(text.slice(start));
    if (typeof data !== 'object' || !data || Array.isArray(data)) return [];
    if (start) blocks.push(block('Arbeitsauftrag',text.slice(0,start)));
    for (const [key,value] of Object.entries(data)) blocks.push(block(key,value));
  } catch { return []; }
  return blocks;
}

@Component({
  selector:'app-run-analysis', imports:[FormsModule, DatePipe],
  templateUrl:'./run-analysis.component.html', styleUrl:'./run-analysis.component.scss'
})
export class RunAnalysisComponent implements OnChanges, OnDestroy {
  @Input() compact = false;
  @Input() stepStatus?: string;
  @Input() runId?: string;
  private readonly api = inject(ApiService);
  private listRequest?: Subscription;
  private selection?: Subscription;
  readonly entries = signal<RunSummary[]>([]);
  readonly current = signal<(RunSummary & {input:string}) | undefined>(undefined);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly blocks = signal<ReturnType<typeof inputBlocks>>([]);
  filter = '';
  selected = '';
  label = (key:string) => names[key] ?? key;

  get visible() {
    const query = this.filter.trim().toLowerCase();
    return this.entries().filter(run => [this.label(run.workflow),run.workflow,run.provider,run.model,run.id,
      this.label(run.state),run.role && this.label(run.role),run.parent].join(' ').toLowerCase().includes(query));
  }

  ngOnChanges() {
    if (this.compact) this.select(this.runId ?? '');
    else this.refresh(this.runId);
  }
  ngOnDestroy() { this.listRequest?.unsubscribe(); this.selection?.unsubscribe(); }

  refresh(id = this.selected) {
    this.listRequest?.unsubscribe();
    this.busy.set(true);
    this.error.set('');
    this.listRequest = this.api.analysisRuns().subscribe({
      next: rows => {
        this.entries.set(rows);
        this.busy.set(false);
        if (id && !rows.some(row => row.id === id)) {
          this.select('');
          this.error.set('Dieser Lauf ist nicht mehr im lokalen Verlauf verfügbar.');
        } else this.select(id || rows[0]?.id || '');
      },
      error: () => { this.busy.set(false); this.error.set('Laufübersicht konnte nicht geladen werden.'); }
    });
  }

  select(id: string) {
    this.selection?.unsubscribe();
    this.current.set(undefined);
    this.selected = id;
    this.blocks.set([]);
    this.error.set('');
    if (!id) return;
    this.selection = this.api.analysisRun(id).subscribe({
      next: detail => { this.blocks.set(inputBlocks(detail.input)); this.current.set(detail); },
      error: () => this.error.set('Keine Eingaben im lokalen Verlauf. Der Lauf ist noch nicht gestartet oder die Daten wurden entfernt.')
    });
  }

  clear() {
    this.listRequest?.unsubscribe();
    this.select('');
    this.listRequest = this.api.clearAnalysisRuns().subscribe({
      next: () => this.entries.set([]),
      error: () => this.error.set('Verlauf konnte nicht geleert werden.')
    });
  }
}
