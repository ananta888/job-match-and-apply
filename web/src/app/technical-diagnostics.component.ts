import { ProfileAnalysisComponent } from './profile-analysis.component';
import { AgentProgressComponent } from './agent-progress.component';
import { RunAnalysisComponent } from './run-analysis.component';
import { Component, Input, OnChanges, OnDestroy, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription, type Observable } from 'rxjs';
import { ApiService } from './api.service';
import type { AgentConfigProfile, AgentProvider, AgentProviderInstallation, DiagnosticResult,
  JobSourceCapabilities, McpRuntimeStatus, SourceStatus } from './models';

const guidance: Record<string, string> = {
  demo: 'Demo ist aktiv. Richte die lokale Jobsuche ein und schalte Demo aus.',
  incompatible: 'Die benötigte Suchfunktion fehlt. Aktualisiere das MCP-Submodul und führe das Basissetup erneut aus.',
  source_missing: 'Diese Quelle fehlt in der laufenden Version. Prüfe die Installation und aktualisiere den Status.',
  policy: 'Der Portalzugriff ist gesperrt. Öffne „Quellen & MCP“ und wähle „Portalzugriff freigeben“.',
  disabled: 'Die Quelle ist deaktiviert. Wähle eine verfügbare Quelle.',
  browser: 'Der Browser fehlt. Führe das StepStone-Setup aus oder teste die Arbeitsagentur ohne Browser.',
  mcp_start: 'MCP ist nicht gestartet. Prüfe den Startpfad unter „Quellen & MCP“ und die Installation unten.',
  portal_error: 'Der Suchdienst läuft, aber das Portal meldet einen Fehler. Teste eine zweite Quelle, um den Fehler einzugrenzen.',
  authentication: 'Die Anmeldung beim Portal fehlt oder ist abgelaufen. Melde dich unter „Quellen & MCP“ erneut an.',
  network: 'Das Portal ist nicht erreichbar. Prüfe Internetverbindung und Proxy.',
  rate_limit: 'Zu viele Anfragen. Warte einige Minuten vor dem nächsten Versuch.',
  timeout: 'Das Portal hat nicht rechtzeitig geantwortet. Teste eine andere Quelle.',
  timed_out: 'Das Modell hat nicht rechtzeitig geantwortet. Teste ein schnelleres Modell.',
  provider_auth_failed: 'Die Anmeldung ist fehlgeschlagen. Prüfe den API-Key für genau diesen Anbieter. Für lokale Agenten findest du „API-Keys pro Provider“ im Agent Center.',
  provider_reported_error: 'Der Agent ist gestartet, meldet aber einen Fehler des Modellanbieters. Prüfe Modellkennung und Zugang im Agent Center.',
  model_unavailable: 'Modell oder API-Endpunkt nicht gefunden. Prüfe Modellkennung und Basis-URL.',
  insufficient_credit: 'Das Guthaben beim Anbieter reicht für den Modellaufruf nicht aus.',
  model_unsupported: 'Die ACP-Anbindung nutzt das im Agenten hinterlegte Modell. Die hier gewählte Modellkennung lässt sich darüber nicht prüfen.',
  provider_unavailable: 'Anbieter nicht erreichbar oder Anfrage abgelehnt. Prüfe Basis-URL, Modellkennung, Guthaben und Verbindung.',
  openrouter_output_truncated: 'Die Modellantwort wurde abgeschnitten. Wähle ein Modell mit größerem Antwortbudget.',
  invalid_response: 'Die Antwort enthielt den Prüfcode nicht im erwarteten JSON-Format. Prüfe die Modellauswahl.',
  emergency_stop: 'Der Not-Aus ist aktiv. Prüfe den Betriebszustand im Agent Center.',
  agent_unavailable: 'Der Agent konnte nicht starten. Prüfe Version, Anmeldung und Laufzeit im Agent Center.',
  blocked: 'Diese Kombination ist nicht freigegeben. Prüfe Agentenprofil, Version und Laufzeit im Agent Center.',
  offline: 'Keine Verbindung zur lokalen API. Starte die App mit npm run dev neu.',
  empty: 'Die Suche hat ohne Fehlermeldung geantwortet, aber keine Stellen geliefert. Probiere eine andere Quelle.'
};

type Area = 'search' | 'agent';
interface Target { provider: AgentProvider; installation: AgentProviderInstallation; key: string }

@Component({
  selector: 'app-technical-diagnostics',
  imports: [ProfileAnalysisComponent, FormsModule, RunAnalysisComponent, AgentProgressComponent],
  templateUrl: './technical-diagnostics.component.html',
  styleUrl: './technical-diagnostics.component.scss'
})
export class TechnicalDiagnosticsComponent implements OnChanges, OnDestroy {
  @Input() providers: AgentProvider[] = [];
  @Input() profile?: AgentConfigProfile;
  @Input() selectedProvider = '';
  @Input() selectedInstallation?: AgentProviderInstallation;
  @Input() capabilities?: JobSourceCapabilities;
  @Input() sources: SourceStatus[] = [];
  @Input() runtime?: McpRuntimeStatus;
  @Input() demo = true;
  @Input() focusArea: Area = 'search';
  @Input() loading = false;
  @Input() runId?: string;
  @Input() openLearning = false;
  showProfile = false;
  showRuns = false;
  readonly open = output<'sources' | 'agents' | 'ai' | 'refresh'>();
  private readonly api = inject(ApiService);
  private readonly subscriptions = new Subscription();
  readonly results = signal<Partial<Record<Area, DiagnosticResult>>>({});
  traceKey?: string;
  readonly active = signal<Area | undefined>(undefined);
  readonly guidance = guidance;
  targets: Target[] = [];
  targetKey = '';
  portal = 'arbeitsagentur';

  ngOnChanges(changes: Record<string, unknown>) {
    if (changes['openLearning']) this.showProfile = this.openLearning;
    if (changes['runId']) {
      this.showRuns = !!this.runId;
      if (this.showRuns) this.showProfile = false;
    }
    if (changes['profile'] || changes['providers'] || changes['selectedProvider']) {
      this.targets = this.providers.flatMap(provider => (provider.installations ?? []).map(installation => ({
        provider, installation, key: JSON.stringify([provider.id, installation.runtimeTarget,
          installation.distribution, installation.executable, installation.version])
      })));
      const preferred = this.targets.find(t => t.provider.id === this.selectedProvider
        && t.installation.runtimeTarget === this.selectedInstallation?.runtimeTarget
        && t.installation.distribution === this.selectedInstallation?.distribution
        && t.installation.executable === this.selectedInstallation?.executable);
      if (!this.targets.some(t => t.key === this.targetKey)) {
        this.targetKey = (preferred ?? this.targets.find(t => t.provider.id === this.selectedProvider)
          ?? this.targets.find(t => !this.blocker(t)) ?? this.targets[0])?.key ?? '';
      }
      this.clear('agent');
    }
    if (changes['demo'] || changes['capabilities'] || changes['runtime']) {
      if (!this.portals.some(p => p.id === this.portal)) this.portal = this.portals[0]?.id ?? 'arbeitsagentur';
      this.clear('search');
    }
  }

  runtimeName(runtime?: string) {
    return runtime === 'darwin' ? 'macOS' : runtime === 'windows' ? 'Windows' : runtime === 'linux' ? 'Linux' : runtime || 'Erkannt';
  }
  get target() { return this.targets.find(t => t.key === this.targetKey); }
  get portals() { return this.capabilities?.sources.filter(p => p.enabled && p.id !== 'linkedin-profile') ?? []; }
  get stepStoneState() {
    return this.sources.some(s => s.id === 'stepstone' && s.browserAvailable) ? 'Browser bereit' : 'Optional · ungeprüft';
  }
  get browserMissing() { return this.sources.some(s => s.id === 'stepstone' && s.browserAvailable === false); }
  get searchReady() { return !this.demo && this.runtime?.launchValidated && this.capabilities?.compatible && this.portals.length; }
  get readyCount() { return this.targets.filter(t => !this.blocker(t)).length; }
  settings(t: Target) {
    return this.profile?.providers.find(p => p.provider === t.provider.id && p.runtimeTarget === t.installation.runtimeTarget
      && (p.runtimeTarget !== 'wsl' || p.wslDistribution === t.installation.distribution));
  }
  name(t: Target) {
    const config = this.settings(t);
    const provider = t.provider.id === 'openrouter'
      ? config?.baseUrl?.startsWith('https://api.deepseek.com') ? 'DeepSeek direkt'
        : !config?.baseUrl || config.baseUrl.includes('openrouter.ai') ? 'OpenRouter' : 'Eigene API'
      : t.provider.name;
    return provider + ' · ' + (t.installation.distribution ?? this.runtimeName(t.installation.runtimeTarget));
  }
  blocker(t: Target) {
    if (t.provider.id === 'acp' && this.settings(t)?.model) return this.guidance['model_unsupported']!;
    if (t.installation.authStatus === 'unauthenticated') return 'Anmeldung oder API-Key fehlt';
    if (t.installation.support === 'untested') return 'Version noch nicht freigegeben';
    if (t.installation.support !== 'supported') return 'Installation fehlt oder wird nicht unterstützt';
    if (this.profile && !this.settings(t)?.enabled) return 'Im Agentenprofil deaktiviert';
    return '';
  }
  clear(area: Area) { this.results.update(current => ({ ...current, [area]: undefined })); }
  refresh() { this.results.set({}); this.open.emit('refresh'); }
  test(area: Area) {
    if (this.active()) return;
    let request: Observable<DiagnosticResult>;
    if (area === 'search') request = this.api.testSearch(this.portal);
    else {
      const t = this.target;
      if (!t || this.blocker(t)) return;
      this.traceKey = crypto.randomUUID();
      request = this.api.testAgent(t.provider.id, t.installation, this.traceKey);
    }
    this.clear(area);
    this.active.set(area);
    const done = (result: DiagnosticResult) => {
      this.results.update(current => ({ ...current, [area]: result }));
      this.active.set(undefined);
    };
    this.subscriptions.add(request.subscribe({
      next: done,
      error: error => done({ code: !error.status ? 'offline' : error.status === 409 ? 'blocked' : area === 'search' ? 'mcp_start' : 'agent_unavailable' })
    }));
  }
  ngOnDestroy() { this.subscriptions.unsubscribe(); }
}
