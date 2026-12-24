// Checks how spoken pieces become sentences. Run: node tests/speech.test.mjs
import { mkdtempSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src', 'main', 'assets', 'www', 'js');
const dir = mkdtempSync(join(tmpdir(), 'angel-'));
for (const f of ['util.js', 'icons.js']) copyFileSync(join(src, f), join(dir, f));
writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
const { joinSpeech } = await import(pathToFileURL(join(dir, 'util.js')).href);
const cases = [
  ['a pause in the middle of a sentence', ['I went to', 'the market today', 'and bought mangoes', 'remind me to call Mom tomorrow'], ['I went to the market today and bought mangoes.', 'Remind me to call Mom tomorrow.']],
  ['separate sentences', ['the meeting went well', 'we start on Monday'], ['The meeting went well.', 'We start on Monday.']],
  ['the engine already adds full stops and capitals', ['I finished the report.', 'And then I slept.', 'What next?'], ['I finished the report.', 'And then I slept.', 'What next?']],
  ['a capital added in the middle is undone', ['call the', 'My bank'], ['Call the my bank.']],
  ['names keep their capital', ['tell the team that', 'Priya is coming'], ['Tell the team that Priya is coming.']],
  ['Hinglish', ['kal shaam ko', 'Rahul se milna hai', 'lekin time fix nahi hai'], ['Kal shaam ko Rahul se milna hai lekin time fix nahi hai.']],
  ['Hindi', ['कल मुझे बैंक जाना है', 'और दूध लाना है', 'माँ को फोन करना है।'], ['कल मुझे बैंक जाना है और दूध लाना है.', 'माँ को फोन करना है।']],
  ['ends on a comma', ['eggs,', 'milk,', 'bread,'], ['Eggs, milk, bread.']],
  ['nothing said', ['', '  ', null], []],
];
let bad = 0;
for (const [name, given, want] of cases) {
  const got = joinSpeech(given);
  if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${name}:\n  wanted ${JSON.stringify(want)}\n  got    ${JSON.stringify(got)}`); }
}
console.log(`${cases.length - bad} of ${cases.length} speech checks passed`);
process.exit(bad ? 1 : 0);
