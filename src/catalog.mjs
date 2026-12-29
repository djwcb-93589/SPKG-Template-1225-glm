import { readFileSync } from 'node:fs';

export const bank = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const byKey = new Map(bank.categories.map(c => [c.key, c]));
for(const c of bank.categories){
  c.rows=readFileSync(new URL('../samples/'+c.key+'.txt',import.meta.url),'utf8').trimEnd().split(/\r?\n/).map(raw=>({raw}));
}
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function check(ok, message, status = 400) {
  if (!ok) throw new Problem(status, message);
}
export function categoryFor(key) {
  const category = byKey.get(key);
  check(category, '未找到该日志类型。', 404);
  return category;
}

export function fieldsFrom(input) {
  check(Array.isArray(input) && input.length <= 256, 'POI 库最多支持 256 项。');
  const unique = new Set();
  return input.map(f => {
    const name = typeof f?.name === 'string' && f.name.trim();
    const description = typeof f?.description === 'string' && f.description.trim();
    check(name && name.length <= 120 && !unique.has(name) && !['__proto__','constructor','prototype'].includes(name),
      'POI 名称为空、过长、重复或为保留字。');
    check(description && description.length <= 3000, '请填写不超过 3000 字的 POI 含义。');
    unique.add(name);
    return {name,description};
  });
}

export function selection(input, inventory) {
  const c = categoryFor(input.category);
  const name = typeof input.name === 'string' && input.name.trim();
  const desc = input.desc ?? '';
  check(name && name.length <= 72, '请填写不超过 72 字的模板名称。');
  check(typeof desc === 'string' && desc.length <= 400, '模板描述最多 400 字。');
  const selected = input.fieldNames;
  check(Array.isArray(selected) && selected.length && selected.length<=256, '请至少选择一个 POI 字段。');
  const fields = inventory.filter(f => selected.includes(f.name));
  check(fields.length === selected.length, '存在未知或重复的 POI 字段，请重新选择。');
  return {category:c.key, name, desc, fieldNames:fields.map(f=>f.name), fields};
}

export function metadata(c){
  const {rows,...info}=c;
  return {...info,path:bank.path,count:rows.length};
}
