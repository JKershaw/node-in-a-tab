'use strict';
const { test } = require('./lib.cjs');
const v = 1;

test('typing-in-the-page', { v, fresh: true, time: 15000 }, async t => {
  // The terminal has the keyboard when the page opens, and what counts is that the typed line ran in sh.
  await t.files({ 'w.js': `require('fs').writeFileSync('typed', process.stdout.isTTY + ' ' + process.argv[2])` });
  await t.sleep(1000);
  await t.page.keyboard.type(`X=yes && cd ${t.dir} && node w.js $X\n`, { delay: 5 });
  for (let i = 0; i < 50 && !(await t.names()).includes('typed'); i++) await t.sleep(100);
  t.ok((await t.names()).includes('typed'), 'a line for sh, typed when the page had opened, did not run');
  await t.sleep(100); t.is(await t.read('typed'), 'true yes', 'what the typed program saw');
});
