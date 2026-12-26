// Run with Node.js 22.18+ from a checkout. All inputs are deterministic ASCII.
const { createHash } = process.getBuiltinModule('node:crypto');
const { mkdirSync, readFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
const { join } = process.getBuiltinModule('node:path');

const output = join(__dirname, '../tests/fixtures/generated');
const marker = 'FCV_END_MARKER';
mkdirSync(output, { recursive: true });

function save(name: string, text: string, extension = '.xml') {
  const file = join(output, name + extension);
  try {
    writeFileSync(file, text, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (!readFileSync(file).equals(Buffer.from(text))) {
    throw new Error(`Move the existing ${name}${extension} aside before regenerating.`);
  }
  const rows = text.split('\n');
  console.log(JSON.stringify({
    file: name + extension,
    bytes: Buffer.byteLength(text),
    lines: rows.length,
    maxLineUnits: rows.reduce((max, row) => Math.max(max, row.length), 0),
    sha256: createHash('sha256').update(text).digest('hex'),
  }));
}

// Keep the two benchmark vaults separate. Copy only the selected files.
if (process.argv.includes('--json')) {
  const rows = Array.from({ length: 15_998 }, (_, id) => JSON.stringify({
    id, label: id === 15_997 ? marker : 'station', payload: 'ab'.repeat(18),
  }));
  save('Large', '[\n' + rows.join(',\n') + '\n]', '.json');
} else {
  const bench = [
    '<catalog>',
    ...Array.from({ length: 15_998 }, (_, i) =>
      `<item id="${String(i).padStart(5, '0')}" group="${i % 8}" active="true" unit="each">sample entry ${i}</item>`),
    marker + '</catalog>',
  ].join('\n');
  save('Bench', bench);
  save('Single', bench.replaceAll('\n', ''));
  save('Cdata', '<root><![CDATA[' + 'x'.repeat(5 * 1024 * 1024) + ']]>' + marker + '</root>');

  const depth = 20_000;
  save('Deep', '<root>\n' + '<layer type="group">\n'.repeat(depth) +
    '</layer>\n'.repeat(depth) + marker + '</root>');
  save('Wide', '<root>\n' + '<node/>\n'.repeat(100_000) + marker + '</root>');
  save('Attrs', '<root\n' +
    Array.from({ length: 8192 }, (_, i) => `attr${i}="value"`).join('\n') +
    '>\n' + marker + '</root>');
  save('Escape', '<root>\n' +
    '<node value="&quot;&amp;&apos;">&lt;&gt;&amp;&#169;&#x3A9;</node>\n'.repeat(16_000) +
    marker + '</root>');
}
