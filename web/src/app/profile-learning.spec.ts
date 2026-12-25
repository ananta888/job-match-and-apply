import {it,expect} from 'vitest';
import {recommendation, type LearningData} from './profile-learning';
it('learns only an absolute majority above threshold and respects fixed defaults and pause',()=>{
  const data:LearningData = {settings:{mode:'auto',threshold:3,limit:200,saveTexts:true,timing:true,margin:40,
    questions:'auto',tone:'auto',document:'auto'},entries:[]};
  const choose = (value:string) => data.entries.push({id:String(data.entries.length),kind:'tone',value,at:''});
  choose('Kreativ');
  choose('Kreativ');
  expect(recommendation(data,'tone').selected).toBeUndefined();
  choose('Kreativ');
  expect(recommendation(data,'tone').selected).toBe('Kreativ');
  data.settings.mode = 'suggest';
  expect(recommendation(data,'tone')).toMatchObject({winner:'Kreativ',selected:undefined});
  data.settings.mode = 'off';
  expect(recommendation(data,'tone').selected).toBeUndefined();
  data.settings.mode = 'auto';
  data.settings.tone = 'Lustig';
  expect(recommendation(data,'tone').selected).toBe('Lustig');
  data.settings.tone = 'auto';
  choose('Defensiv');
  choose('Defensiv');
  choose('Sachlich');
  expect(recommendation(data,'tone').winner).toBeUndefined();
});
