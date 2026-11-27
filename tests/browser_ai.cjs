// Build with python tests/browser_fixture.py; serve test-results/pages-browser on port 18766.
// Requires Playwright and PAPER_BROWSER pointing to an installed headless Chromium.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PAPER_BROWSER});
  try {
    const context=await browser.newContext(), page=await context.newPage({viewport:{width:1440,height:1000}});
    const failures=[];
    let directCalls=0;
    page.on('pageerror',e=>failures.push(e.message));
    await context.route('https://api.deepseek.com/**', route=>{ directCalls++; return route.abort(); });
    await page.goto(process.env.PAPER_TEST_URL || 'http://127.0.0.1:18766/paperclaw/');
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='32');
    assert.ok(await page.locator('#conferenceChoices input[value="INFOCOM"]').isChecked());
    assert.equal(await page.locator('#cloudSource').count(),0);
    const phrase = page.locator('#wordCloud button[data-keyword="online scheduling"]');
    const systems = page.locator('#wordCloud button[data-keyword="systems"]');
    await phrase.click();
    assert.equal(await page.locator('#visibleCount').innerText(),'2');
    await systems.click();
    assert.equal(await page.locator('#visibleCount').innerText(),'32');
    assert.equal(await page.locator('#wordCloud button[aria-pressed="true"]').count(),2);
    await phrase.click();
    assert.equal(await page.locator('#visibleCount').innerText(),'30');
    await page.locator('#clearCloud').click();
    assert.equal(await page.locator('#visibleCount').innerText(),'32');
    await page.locator('#filterTopic').selectOption('networking');
    assert.equal(await page.locator('#visibleCount').innerText(),'2');
    await page.locator('#filterTopic').selectOption('');
    await page.locator('#categorySummary').click();
    await page.getByRole('checkbox',{name:'特别分类',exact:true}).check();
    assert.equal(await page.locator('#visibleCount').innerText(),'3');
    await page.locator('#clearCategories').click();
    await page.locator('.paper-chat').first().click();
    await page.locator('[data-question]').first().click();
    assert.ok(await page.locator('#sendChat').isDisabled());
    await page.locator('#chatConnection').click();
    await page.locator('#aiAccountDialog').waitFor({state:'visible'});
    assert.ok(await page.locator('#accountSignIn').isDisabled());
    assert.equal(await page.locator('#useLocalAi, #aiSettingsDialog, #aiKey').count(),0);
    await page.locator('#closeAiAccount').click();
    for(const width of [1440,900,390]){
      await page.setViewportSize({width,height:1000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.ok(await page.locator('#paperChat').evaluate(node=>node.getBoundingClientRect().width<=innerWidth));
    }
    await page.screenshot({path:'test-results/chat-mobile.png'});
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('#closePaperChat').click();
    await page.locator('#conferenceChoices input[value="HPCA"]').check();
    await page.locator('#conferenceChoices input[value="INFOCOM"]').uncheck();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='0');
    assert.match(await page.locator('#groups').innerText(),/HPCA 2026/);
    assert.match(await page.locator('#groups').innerText(),/尚未收录/);
    const hostedUrl = 'https://abcdefghijklmnopqrst.supabase.co';
    const password = 'fixture-hosted-user-pw', token = 'fixture.user.token';
    const hostedModels = [];
    await page.route('**/manifest.json', async route => {
      const original = await route.fetch();
      const manifest = await original.json();
      await route.fulfill({response:original, json:{...manifest, auth:{url:hostedUrl, publishable_key:'sb_publishable_fixture'}}});
    });
    await page.route(hostedUrl + '/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
      if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
      if (path === '/auth/v1/token') {
        return route.fulfill(request.postDataJSON().password === password ? {headers, json:{access_token:token,expires_in:3600}} : {status:400, headers});
      }
      assert.equal(request.headers().authorization, 'Bearer ' + token);
      if (path === '/auth/v1/logout') return route.fulfill({status:204, headers});
      if (request.method() === 'GET') return route.fulfill({headers, json:{model:'deepseek-flash'}});
      assert.equal(path, '/functions/v1/paperclaw-chat');
      assert.deepEqual(Object.keys(request.postDataJSON()).sort(), ['abstract','history','model','question','title']);
      hostedModels.push(request.postDataJSON().model);
      return route.fulfill({headers, json:{content:'服务端回答。',truncated:false}});
    });
    await page.reload();
    await page.getByRole('button',{name:'登录 AI 账号',exact:true}).first().click();
    assert.equal(await page.locator('#useLocalAi, #aiKey').count(),0);
    await page.locator('#accountEmail').fill('fixture@example.org');
    await page.locator('#accountPassword').fill('wrong');
    await page.locator('#accountSignIn').click();
    await page.locator('#accountError').waitFor({state:'visible'});
    await page.locator('#accountPassword').fill(password);
    await page.locator('#accountSignIn').click();
    await page.locator('#aiAccountDialog').waitFor({state:'hidden'});
    await page.reload();
    await page.getByRole('button',{name:'AI 账号 · 已登录',exact:true}).waitFor();
    await page.locator('.paper-chat').first().click();
    assert.equal(await page.locator('#chatModel').inputValue(),'deepseek-flash');
    await page.locator('#chatQuestion').fill('Use the hosted account');
    await page.locator('#sendChat').click();
    await page.getByText('服务端回答。',{exact:true}).waitFor();
    await page.locator('#chatModel').selectOption('deepseek-v4-pro');
    await page.locator('#chatQuestion').fill('Use the Pro model');
    await page.locator('#sendChat').click();
    await page.waitForFunction(()=>document.querySelectorAll('#chatMessages .assistant').length===2);
    assert.deepEqual(hostedModels,['deepseek-flash','deepseek-v4-pro']);
    assert.equal(directCalls,0);
    assert.ok(!(await page.evaluate(()=>JSON.stringify(sessionStorage))).includes(password));
    await page.locator('#chatConnection').click();
    await page.locator('#accountSignOut').click();
    assert.ok(await page.locator('#sendChat').isDisabled());
    assert.ok(!(await page.evaluate(()=>JSON.stringify(sessionStorage))).includes(token));
    assert.deepEqual(failures,[]);
    console.log('Passed frontend filters, server-only AI login and chat, Flash/Pro selection, logout, and responsive layout.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
