import fs from 'fs';

test('fonts are not loaded from Google at runtime', () => {
  for (const file of ['styles/globals.css', 'styles/display.css', 'public/offline.html']) {
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/https?:\/\/fonts\.google(?:apis|static)\.com/i);
  }
});
