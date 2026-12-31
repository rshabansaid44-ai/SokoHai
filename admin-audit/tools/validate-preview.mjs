import { chromium } from 'playwright';
const b = await chromium.launch();
const sections = ['overview','users','roles','products','posts','pricing','promotions','finance','subscriptions','payments','reports','security','settings'];
let errs = [];
for (const s of sections) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(s + ': ' + e.message));
  await p.goto('file:///home/user/sokohai/admin-audit/SOKOHAI-ADMIN-PREVIEW.html#' + s);
  await p.waitForTimeout(250);
  const len = (await p.textContent('#view')).trim().length;
  const navCount = await p.locator('#nav button').count();
  const tables = await p.locator('#view table').count();
  console.log(s.padEnd(14), 'viewChars=' + String(len).padEnd(6), 'navButtons=' + navCount, 'tables=' + tables);
  await ctx.close();
}
// role switch check
const ctx = await b.newContext(); const p = await ctx.newPage();
await p.goto('file:///home/user/sokohai/admin-audit/SOKOHAI-ADMIN-PREVIEW.html#overview');
await p.selectOption('#roleSelect', 'financeAdmin');
await p.waitForTimeout(250);
const navTxt = await p.textContent('#nav');
console.log('financeAdmin sees finance?', navTxt.includes('Fedha'), '| sees users?', navTxt.includes('Watumiaji'), '| sees products?', navTxt.includes('Bidhaa'));
await p.click('[data-sec="products"]').catch(()=>{});
await p.waitForTimeout(200);
console.log('denied toast shown?', (await p.textContent('#toasts')).includes('hairuhusu'));
await b.close();
console.log('PAGE ERRORS:', errs.length ? errs : 'none');
