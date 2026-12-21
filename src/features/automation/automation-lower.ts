import { cased, ignorable, lowercase, uppercase } from './case-data';

const targets = [...lowercase];
const mappings = new Map([...uppercase].map((char, i) => [char, targets[i]] as const));
mappings.set('İ', 'i\u0307');

// Match private.automation_lower even when the runtime ships different ICU data.
export function automationLower(value: string): string {
  if (!/[^\x00-\x7f]/u.test(value)) return value.toLowerCase();
  const chars = [...value];
  let precedingCased = false;
  let result = '';
  for (const [index, char] of chars.entries()) {
    if (char === 'Σ' && precedingCased) {
      let next = index + 1;
      while (next < chars.length && ignorable.test(chars[next])) next++;
      result += next < chars.length && cased.test(chars[next]) ? 'σ' : 'ς';
    } else {
      result += mappings.get(char) ?? char;
    }
    if (!ignorable.test(char)) precedingCased = cased.test(char);
  }
  return result;
}
