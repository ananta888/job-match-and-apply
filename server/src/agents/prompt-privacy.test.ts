import { expect, it } from 'vitest';
import { maskPrompt } from './prompt-privacy.js';

it('filters identity, extracted CV fields, addresses and extra terms before dispatch', () => {
  const task = JSON.stringify({ text: 'Anna Test, Teststraße 9, 12345 Bonn, a@example.org, Muster GmbH, Python' });
  const result = maskPrompt(task, {name:true,address:true,contact:true,extra:'Muster GmbH'}, [], [{field:'full_name', value:'Anna Test'}]);
  expect(JSON.parse(result).text).toContain('Python');
  expect(result).not.toMatch(/Anna|Test|Bonn|12345|example|Muster/);
});

it('preserves unselected data and filters each selected identity', () => {
  expect(maskPrompt('Alex Demo in Ulm', {name:true,address:false,contact:false,extra:''},
    [{fullName:'Alex Demo',location:'Ulm',phone:'',email:'',linkedin:''}], [])).toBe('[Name] in Ulm');
});
