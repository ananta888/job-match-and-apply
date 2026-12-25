import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { LocalAgentVaultKeyProvider, openSealed, seal } from '../agents/encrypted-run-store.js';
import { answerToneSchema } from '../agents/finalizer-questions.js';

const document = z.enum(['cover_letter','cv','email']);
const questions = z.enum(['on','off']);
const preferences = z.object({
  timing:z.boolean(),
  margin:z.number().int().min(30).max(50),
  mode:z.enum(['auto','suggest','off']),
  saveTexts:z.boolean(),
  threshold:z.union([z.literal(2),z.literal(3),z.literal(5)]),
  limit:z.union([z.literal(50),z.literal(200),z.literal(500)]),
  tone:answerToneSchema.or(z.literal('auto')),
  document:document.or(z.literal('auto')),
  questions:questions.or(z.literal('auto'))
}).strict();

const choice = <K extends string,T extends z.ZodTypeAny>(kind:K,value:T) =>
  z.object({kind:z.literal(kind),value}).strict();
const event = z.discriminatedUnion('kind',[
  choice('tone',answerToneSchema),choice('document',document),choice('questions',questions),
  choice('design',z.enum(['klar','alain','classic'])),choice('workflow',z.enum(['quick','guided'])),
  choice('job',z.enum(['saved','hidden','neutral','applied','excluded'])),
  choice('topic',z.enum(['auto','add','partial','link','omit','brief','emphasize','question','accept','all','reset'])),
  choice('action',z.enum(['search','match','local','create','finish','compare','revise','import','confirm','reject','retry','undo','rewrite_block','new_block','apply_block'])),
  choice('radius',z.string().regex(/^(?:[0-9]|[1-9][0-9]|1[0-9]{2}|200)$/)),
  z.object({kind:z.literal('text'),value:z.enum(['topic','answer','feedback','revision','query','instruction','cv_change','letter_block']),
    text:z.string().trim().min(1).max(8192).optional()}).strict()
]);
const settings = z.object({action:z.literal('settings'),changes:preferences.partial()}).strict();
export const learningChange = z.discriminatedUnion('action',[
  settings, z.object({action:z.literal('record'),event}).strict(),
  z.object({action:z.literal('remove'),id:z.string().uuid()}).strict(),
  z.object({action:z.literal('clear'),scope:z.enum(['texts','history','settings'])}).strict()
]);
const entry = z.object({
  id:z.string().uuid(),at:z.string().datetime(),kind:z.string(),value:z.string(),text:z.string().optional()
});
const schema = z.object({settings:preferences,entries:z.array(entry).max(500)});
type Data = z.infer<typeof schema>;
const empty = (): Data => ({settings:{timing:true,margin:40,mode:'auto',saveTexts:true,threshold:3,limit:200,tone:'auto',document:'auto',questions:'auto'},entries:[]});

export class ProfileLearningStore {
  private readonly memory = new Map<string,Data>();
  private readonly keys: LocalAgentVaultKeyProvider;
  private tail = Promise.resolve();
  constructor(private readonly root?:string) {
    this.keys = new LocalAgentVaultKeyProvider(root && join(root,'profile-learning.key'));
  }

  private path(id:string) {
    return join(this.root!,createHash('sha256').update(id).digest('hex') + '.vault');
  }

  private async read(id:string):Promise<Data> {
    if (!this.root) return structuredClone(this.memory.get(id) ?? empty());
    let encrypted:string;
    try { encrypted = await readFile(this.path(id),'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty();
      throw error;
    }
    return schema.parse(openSealed(encrypted,await this.keys.key(),'profile-learning/' + id));
  }

  private async write(id:string,data:Data) {
    if (!this.root) { this.memory.set(id,structuredClone(data)); return; }
    await mkdir(this.root,{recursive:true,mode:0o700});
    const file = this.path(id);
    const temp = file + '.' + randomUUID();
    try {
      await writeFile(temp,seal(data,await this.keys.key(),'profile-learning/' + id),{mode:0o600,flag:'wx'});
      await rename(temp,file);
    } finally { await rm(temp,{force:true}); }
  }

  private queue<T>(task:()=>Promise<T>) {
    const next = this.tail.then(task);
    this.tail = next.then(()=>undefined,()=>undefined);
    return next;
  }

  delete(id:string) {
    return this.queue(async () => {
      if (this.root) await rm(this.path(id),{force:true});
      else this.memory.delete(id);
    });
  }

  access(id:string, change?:z.infer<typeof learningChange>) {
    return this.queue(async () => {
      const data = await this.read(id);
      if (!change) return data;
      if (change.action === 'record') {
        if (data.settings.mode === 'off') return data;
        const item = change.event;
        const {kind,value} = item;
        const text = kind === 'text' && data.settings.saveTexts ? item.text : undefined;
        data.entries.unshift({id:randomUUID(),at:new Date().toISOString(),kind,value,...(text ? {text} : {})});
      } else if (change.action === 'settings') {
        data.settings = preferences.parse({...data.settings,...change.changes});
      } else if (change.action === 'remove') {
        data.entries = data.entries.filter(e => e.id !== change.id);
      } else if (change.scope === 'settings') data.settings = empty().settings;
      else if (change.scope === 'history') data.entries = [];
      else for (const e of data.entries) delete e.text;
      data.entries = data.entries.slice(0,data.settings.limit);
      await this.write(id,data);
      return data;
    });
  }
}
