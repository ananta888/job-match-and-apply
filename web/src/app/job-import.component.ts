import { Component, inject, OnDestroy, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import type { ImportedJob, JobImportResult } from './models';

const blank=():ImportedJob=>({title:'',company:'',location:'',workModel:'unknown',employmentType:'unknown',description:''});

@Component({
  selector:'app-job-import',
  imports:[FormsModule],
  templateUrl:'./job-import.component.html',
  styleUrl:'./job-import.component.scss'
})
export class JobImportComponent implements OnDestroy {
  readonly imported=output<JobImportResult>();
  private api=inject(ApiService);
  private request?:Subscription;
  private reader?:FileReader;
  readonly error=signal('');
  readonly busy=signal<'reading'|'saving'|''>('');
  readonly preview=signal<ImportedJob|undefined>(undefined);
  readonly advanced=signal(false);
  url='';
  pasted='';

  ngOnDestroy() { this.cancel(); }
  cancel() {
    this.request?.unsubscribe();
    this.reader?.abort();
    this.busy.set('');
  }
  reset() {
    this.cancel();
    this.url='';
    this.pasted='';
    this.preview.set(undefined);
    this.advanced.set(false);
    this.error.set('');
  }
  fail(message:string) {
    this.busy.set('');
    this.advanced.set(true);
    this.error.set(message);
  }
  readFile(input:HTMLInputElement) {
    const file=input.files?.[0];
    input.value='';
    if (!file || this.busy()) return;
    if (file.size>8*1024*1024) return this.fail('Bitte wähle eine Datei bis 8 MiB oder kopiere den Text.');
    this.busy.set('reading');
    const reader=this.reader=new FileReader();
    reader.onerror=()=>this.fail('Die Datei ist nicht lesbar. Bitte füge den Anzeigentext ein.');
    reader.onload=()=>this.read({fileName:file.name,base64:String(reader.result).split(',')[1] ?? ''});
    reader.readAsDataURL(file);
  }
  read(source:Parameters<ApiService['previewJob']>[0]) {
    this.busy.set('reading');
    this.error.set('');
    this.request=this.api.previewJob(source).subscribe({
      next:data=>{ this.preview.set(data); this.busy.set(''); },
      error:err=>this.fail(err.error?.detail || 'Abruf fehlgeschlagen. Du kannst den Text hier einfügen oder eine Datei wählen.')
    });
  }
  manual() {
    this.error.set('');
    this.preview.set({...blank(),description:this.pasted});
  }
  save(dialog:HTMLDialogElement) {
    const data=this.preview();
    if (!data || this.busy()) return;
    this.busy.set('saving');
    this.error.set('');
    this.request=this.api.importJob({...data,url:this.url.trim()}).subscribe({
      next:result=>{ this.busy.set(''); dialog.close(); this.reset(); this.imported.emit(result); },
      error:err=>this.fail(err.error?.detail || 'Die Stelle konnte nicht gespeichert werden. Deine Eingaben bleiben erhalten.')
    });
  }
}
