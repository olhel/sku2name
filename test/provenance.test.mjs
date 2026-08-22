import test from 'node:test';
import assert from 'node:assert/strict';
import { firstDocumentedRow, renameNote } from '../src/render/components.mjs';

// The components return the Raw wrapper the template tag produces, so tests
// read .value, which is the markup that actually ships.
const markup = (value) => (value && value.value !== undefined ? value.value : String(value ?? ''));
const row = (...args) => markup(firstDocumentedRow(...args));
const note = (...args) => markup(renameNote(...args));

/* ---------- when Microsoft first published it ---------- */

test('a real first-appearance date is shown plainly', () => {
  const out = row('2025-03-14', '2021-03-17');
  assert.match(out, /First documented/);
  assert.match(out, /14 Mar 2025/);
  assert.ok(!/Before/.test(out));
});

// 321 of 1,419 entities were already present in the earliest revision that
// parses. Printing that date bare would invent an addition date for nearly a
// quarter of the catalogue.
test('an entity older than our history says "Before", not a made-up date', () => {
  assert.match(row('2021-03-17', '2021-03-17'), /Before 17 Mar 2021/);
});

test('anything at or before the floor is treated as the floor', () => {
  assert.match(row('2021-01-01', '2021-03-17'), /Before/);
});

test('no date, or no floor to judge it against, produces no row', () => {
  assert.equal(row(null, '2021-03-17'), '');
  // Without a floor, a bare date could be a fabricated addition for one of the
  // 321, so the row is withheld rather than guessed at.
  assert.equal(row('2025-01-01', null), '');
});

/* ---------- what Microsoft used to call it ---------- */

test('a single former name reads as one sentence', () => {
  const out = note([{ name: 'Office 365 Advanced Threat Protection (Plan 1)', until: '2021-05-21' }]);
  assert.match(out, /Microsoft called this/);
  assert.match(out, /Office 365 Advanced Threat Protection \(Plan 1\)/);
  assert.match(out, /21 May 2021/);
});

// PROJECTPROFESSIONAL verbatim: two renames, where the sequence carries more
// than an unordered list would.
test('a chain of renames reads in order', () => {
  const out = note([
    { name: 'PROJECT ONLINE PROFESSIONAL', until: '2021-08-19' },
    { name: 'Project Plan 3', until: '2024-11-13' },
  ]);
  const first = out.indexOf('PROJECT ONLINE PROFESSIONAL');
  const second = out.indexOf('Project Plan 3');
  assert.ok(first > -1 && second > first, 'oldest first');
  assert.match(out, /then/);
  assert.match(out, /19 Aug 2021/);
  assert.match(out, /13 Nov 2024/);
});

// Microsoft published "Microsoft Teams Phone Resoure Account" for two years.
// It belongs in the search index because somebody may have copied it, but
// printing it here would repeat a typo as though it were a product name.
test('an upstream typo is kept out of the visible note', () => {
  const out = note([
    { name: 'MICROSOFT 365 PHONE SYSTEM - VIRTUAL USER', until: '2022-09-01' },
    { name: 'Microsoft Teams Phone Resoure Account', until: '2024-07-24', likelyTypo: true },
  ]);
  assert.match(out, /MICROSOFT 365 PHONE SYSTEM - VIRTUAL USER/);
  assert.ok(!/Resoure/.test(out), 'the typo must not be presented as a former name');
});

test('a chain of nothing but typos renders no note', () => {
  assert.equal(note([{ name: 'Whatever Typoo', until: '2024-01-01', likelyTypo: true }]), '');
  assert.equal(note([]), '');
  assert.equal(note(null), '');
});

test('the note says old names remain searchable, because they do', () => {
  assert.match(note([{ name: 'Old Name', until: '2023-01-01' }]), /searchable/);
});

test('a former name is escaped, not injected', () => {
  const out = note([{ name: '<script>x</script>', until: '2023-01-01' }]);
  assert.ok(!out.includes('<script>'), 'upstream text is never trusted as markup');
  assert.match(out, /&lt;script&gt;/);
});
