import { Component, inject, Injectable, Input, OnChanges, OnDestroy, signal } from '@angular/core';
import { finalize, Observable, shareReplay, Subscription } from 'rxjs';
import { ApiService } from './api.service';
import type { RunSummary } from './models';
import { RunAnalysisComponent } from './run-analysis.component';

const labels: Record<string, string> = {
  unchanged: 'Keine Änderung', needs_input: 'Wartet auf Antworten', pending: 'Wartet', queued: 'Eingereiht', starting: 'Startet', running: 'Läuft', retrying: 'Neuer Versuch',
  validating: 'Prüfung', applying: 'Übernahme', waiting_for_input: 'Antwort nötig', waiting_for_approval: 'Wartet auf Freigabe',
  cancel_requested: 'Abbruch angefragt', cancelling: 'Wird abgebrochen', cancelled: 'Abgebrochen', skipped: 'Übersprungen',
  succeeded: 'Fertig', suggestions_ready: 'Vorschläge bereit', applied: 'Übernommen', timed_out: 'Zeitlimit erreicht',
  failed: 'Fehler', expired: 'Abgelaufen', policy_blocked: 'Blockiert', orphaned: 'Unterbrochen', recovering: 'Wiederanlauf',
  evidence_reviewer: 'Belege', author: 'Entwurf', ats_reviewer: 'ATS-Prüfung',
  recruiter_style_reviewer: 'Stilprüfung', finalizer: 'Abschluss'
};

export function agentStepName(role: string) { return labels[role] ?? role; }

export function clockTime(ms: number) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

@Injectable({ providedIn: 'root' })
class ActiveRuns {
  private api = inject(ApiService);
  private pending?: Observable<RunSummary[]>;
  read() {
    return this.pending ??= this.api.analysisRuns().pipe(
      finalize(() => this.pending = undefined), shareReplay({bufferSize: 1, refCount: true})
    );
  }
}

@Component({
  selector: 'app-agent-progress',
  imports: [RunAnalysisComponent],
  templateUrl: './agent-progress.component.html',
  styleUrl: './agent-progress.component.scss'
})
export class AgentProgressComponent implements OnChanges, OnDestroy {
  @Input({required:true}) roleName = '';
  @Input({required:true}) state = '';
  @Input() runId?: string;
  @Input() traceKey?: string;
  @Input() estimateMs?: number;
  @Input() timeoutMs?: number;
  @Input() previousTimeoutMs?: number;
  @Input() recordedMs?: number;
  @Input() started?: string;
  @Input() attempts?: number;
  @Input() retained = false;
  readonly summary = signal<RunSummary | undefined>(undefined);
  readonly now = signal(Date.now());
  readonly opened = signal(false);
  readonly time = clockTime;
  private readonly runs = inject(ActiveRuns);
  private timer?: ReturnType<typeof setInterval>;
  private request?: Subscription;

  get title() { return agentStepName(this.roleName); }
  get status() { return this.retained ? 'Übernommen' : labels[this.state] ?? this.state; }
  get done() { return ['succeeded','suggestions_ready','applied'].includes(this.state); }
  get failed() { return ['timed_out','failed','orphaned','policy_blocked','expired'].includes(this.state); }
  get running() {
    return ['starting','running','retrying','waiting_for_approval','waiting_for_input','cancel_requested','cancelling','recovering'].includes(this.state);
  }
  get limit() { return this.timeoutMs ?? this.summary()?.timeoutMs; }
  get estimate() { return !this.previousTimeoutMs && !this.failed ? this.estimateMs : undefined; }
  get elapsed() {
    const row = this.summary();
    if (!this.running && this.recordedMs) return this.recordedMs;
    if (row?.elapsedMs != null) return row.elapsedMs;
    const start = Date.parse(row?.started ?? this.started ?? '');
    return this.running && Number.isFinite(start) ? Math.max(0, this.now() - start) : undefined;
  }
  get value() {
    if (this.done || this.state === 'unchanged' || this.state === 'needs_input') return 100;
    const duration = this.estimate ?? this.limit;
    if (this.elapsed !== undefined && duration) {
      if (this.running && this.elapsed >= duration) return null;
      return Math.min(100, 100 * this.elapsed / duration);
    }
    return this.running ? null : 0;
  }
  ngOnChanges() {
    this.stop();
    this.summary.set(undefined);
    this.now.set(Date.now());
    if (!this.runId && !this.traceKey) return;
    this.refresh();
    if (this.running) {
      this.timer = setInterval(() => {
        this.now.set(Date.now());
        if (!this.summary() && this.request?.closed) this.refresh();
      }, 1000);
    }
  }
  private refresh() {
    this.request = this.runs.read().subscribe({
      next: rows => this.summary.set(rows.find(row => this.runId ? row.id === this.runId : row.traceKey === this.traceKey)),
      error: () => this.summary.set(undefined)
    });
  }
  private stop() { clearInterval(this.timer); this.request?.unsubscribe(); }
  ngOnDestroy() { this.stop(); }
}
