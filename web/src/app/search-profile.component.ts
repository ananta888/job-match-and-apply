import { Component, Input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { SearchProfile, SearchSuggestions, WorkModel } from './models';

export function searchIssue(p: SearchProfile): string {
  const terms = split(p.query);
  if (!terms.length || terms.some(term => term.length < 2) || terms.length > 5 || p.query.length > 120)
    return 'Bitte 1 bis 5 Suchbegriffe mit jeweils mindestens 2 Zeichen eingeben (insgesamt bis 120 Zeichen).';
  if (!Number.isInteger(p.radiusKm) || p.radiusKm < 0 || p.radiusKm > 200) return 'Wähle einen Umkreis von 0 bis 200 km.';
  if (p.regions.filter(place => !/^(remote|home-?office|mobil)$/i.test(place)).length > 5) return 'Wähle höchstens fünf Orte.';
  const w = p.scoring;
  if (w && (Object.values(w).some(n => !Number.isInteger(n) || n < 0 || n > 100)
    || !(w.mustHave || w.niceToHave || (p.regions.length && w.region) || (p.workModels.length && w.workModel))))
    return 'Gewichte von 0 bis 100 eingeben. Mindestens eine aktive Regel braucht Punkte.';
  return '';
}

function split(value: string) {
  return [...new Set(value.split(/[,;]/).map(v => v.trim()).filter(Boolean))];
}

@Component({
  selector: 'app-search-profile',
  imports: [FormsModule],
  templateUrl: './search-profile.component.html',
  styleUrl: './search-profile.component.scss'
})
export class SearchProfileComponent {
  @Input({ required: true }) profile!: SearchProfile;
  @Input() saved?: SearchProfile;
  @Input() hints?: SearchSuggestions;
  readonly choose = output<SearchProfile>();
  readonly typedQuery = output<string>();
  readonly models: { key: WorkModel; label: string }[] = [
    { key: 'remote', label: 'Remote' }, { key: 'hybrid', label: 'Hybrid' }, { key: 'onsite', label: 'Vor Ort' }
  ];
  readonly weights = [
    { key: 'mustHave', label: 'Muss' }, { key: 'niceToHave', label: 'Wunsch' },
    { key: 'region', label: 'Ort' }, { key: 'workModel', label: 'Arbeitsmodell' }
  ] as const;
  readonly defaults = { mustHave: 60, niceToHave: 20, region: 10, workModel: 10 };
  readonly fields = [
    { key: 'mustHave', label: 'Muss enthalten' }, { key: 'niceToHave', label: 'Wünschenswert' },
    { key: 'exclude', label: 'Ausschließen' }
  ] as const;
  readonly split = split;
  readonly issue = searchIssue;
  get personal() { return this.profile.name !== 'Allgemein'; }
  get places() { return [...new Set([...this.profile.regions, ...(this.personal ? this.hints?.places ?? [] : []), ...this.saved?.regions ?? []])]; }
  template(value: 'cv' | 'saved' | 'blank') {
    const source = value === 'saved' ? this.saved : value === 'cv' ? this.hints?.profile : undefined;
    const sourceIds = this.profile.sourceIds;
    this.choose.emit(structuredClone(source
      ? { ...source, sourceIds: value === 'saved' ? source.sourceIds : sourceIds }
      : { name: 'Allgemein', query: '', regions: [], radiusKm: 50, workModels: [], employmentTypes: [],
        mustHave: [], niceToHave: [], exclude: [], sourceIds }));
  }
  toggle<T extends string>(values: T[], key: T): T[] {
    return values.includes(key) ? values.filter(v => v !== key) : [...values, key];
  }
  setWeight(key: keyof typeof this.defaults, weight: number) {
    this.profile.scoring = { ...this.profile.scoring ?? this.defaults, [key]: weight };
  }
  updateSalary(value: number | null) {
    if (value) this.profile.minSalary = value;
    else delete this.profile.minSalary;
  }
}
