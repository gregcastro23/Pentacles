// SpacetimeDB 2.10 generates enum-keyed indexes its own C# SDK cannot compile.
// Use the enum's integer value inside the SDK cache and keep the typed lookup.
import { readFileSync, writeFileSync } from 'node:fs';

const indexes = [
  ['DeckSlot', 'Loadout', 'Loadout', 'BTree'],
  ['Ephemeris', 'Body', 'Planet', 'Unique'],
  ['MeleeTable', 'State', 'MeleeState', 'BTree'],
];

for (const [row, column, type, kind] of indexes) {
  const path = new URL(`../unity/Assets/Autogen/Tables/${row}.g.cs`, import.meta.url);
  const source = readFileSync(path, 'utf8');
  const original = `${kind}IndexBase<${type}>
            {
                protected override ${type} GetKey(${row} row) => row.${column};`;
  const lookup = kind === 'Unique'
    ? `${row}? Find(${type} value) => base.Find((int)value);`
    : `IEnumerable<${row}> Filter(${type} value) => base.Filter((int)value);`;
  const replacement = `${kind}IndexBase<int>
            {
                protected override int GetKey(${row} row) => (int)row.${column};
                public ${lookup}`;
  if (source.includes(replacement)) continue;
  if (!source.includes(original)) throw new Error(`Review the SDK compatibility patch for ${row}.${column}`);
  writeFileSync(path, source.replace(original, replacement));
}
