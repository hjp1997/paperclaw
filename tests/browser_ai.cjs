// Build with python tests/browser_fixture.py; serve test-results/pages-browser on port 18766.
// Requires Playwright and PAPER_BROWSER pointing to an installed headless Chromium.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PAPER_BROWSER});
  try {
    const context=await browser.newContext(), page=await context.newPage({viewport:{width:1440,height:1000}});
    const failures=[], calls=[]; let mode='ok', foreignRequests=0;
    const key='browser-test-secret-key';
    page.on('pageerror',e=>failures.push(e.message));
    await context.route('https://evil.invalid/**',route=>{foreignRequests++;return route.abort();});
    await context.route('https://api.deepseek.com/chat/completions',async route=>{
      const request=route.request();
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json'};
      if(request.method()==='OPTIONS') return route.fulfill({status:204,headers,body:''});
      calls.push({body:request.postDataJSON(),headers:request.headers(),url:request.url()});
      if(mode==='denied') return route.fulfill({status:401,headers,body:JSON.stringify({error:key})});
      if(mode==='redirect') return route.fulfill({status:307,headers:{...headers,Location:'https://evil.invalid/collect'},body:''});
      if(mode==='hold') await new Promise(resolve=>setTimeout(resolve,800));
      try {await route.fulfill({status:200,headers,body:JSON.stringify({choices:[{finish_reason:'stop',message:{content:'基于摘要的回答。<img src=x onerror=window.poisoned=true>'}}]})});} catch {}
    });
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
    const titleA=await page.locator('.paper h3').first().innerText();
    await page.locator('.paper-chat').first().click();
    await page.locator('[data-question]').first().click();
    assert.ok(await page.locator('#sendChat').isDisabled());
    await page.locator('#chatConnection').click();
    assert.equal(await page.locator('#aiDeepSeekModel').inputValue(),'deepseek-flash');
    await page.locator('#aiKey').fill(key);
    await page.locator('#aiSettingsForm [type=submit]').click();
    assert.equal(await page.locator('#aiKey').inputValue(),'');
    assert.equal(calls.length,0);
    await page.locator('#sendChat').click();
    await page.waitForSelector('.chat-message.assistant');
    assert.equal(calls.length,1);
    assert.equal(calls[0].headers.authorization,'Bearer '+key);
    assert.ok(!JSON.stringify(calls[0].body).includes(key));
    assert.ok(calls[0].body.messages[1].content.includes(titleA));
    assert.deepEqual(calls[0].body.thinking,{type:'disabled'});
    assert.equal(calls[0].body.model,'deepseek-flash');
    assert.equal(await page.locator('#chatMessages img').count(),0);
    assert.equal(await page.evaluate(()=>Boolean(window.poisoned)),false);
    assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage))).includes(key));
    await page.locator('#closePaperChat').click();
    await page.locator('.paper-chat').nth(1).click();
    assert.equal(await page.locator('.chat-message').count(),0);
    await page.locator('#chatModel').selectOption('deepseek-v4-pro');
    await page.locator('#chatQuestion').fill('仅讨论本篇');
    await page.locator('#sendChat').click();
    await page.waitForSelector('.chat-message.assistant');
    assert.ok(!JSON.stringify(calls[1].body.messages).includes(titleA));
    assert.equal(calls[1].body.model,'deepseek-v4-pro');
    await page.locator('#closePaperChat').click();
    await page.locator('.paper-chat').first().click();
    assert.equal(await page.locator('.chat-message.assistant').count(),1);
    mode='denied';
    await page.locator('#chatQuestion').fill('再次提问');
    await page.locator('#sendChat').click();
    await page.waitForFunction(()=>document.querySelector('#chatError').textContent.includes('Key 无效'));
    assert.ok(!(await page.locator('#chatError').innerText()).includes(key));
    mode='redirect';
    await page.locator('#sendChat').click();
    await page.waitForFunction(()=>document.querySelector('#chatError').textContent.includes('连接失败'));
    assert.equal(foreignRequests,0);
    mode='hold';
    await page.locator('#sendChat').click();
    await page.locator('#stopChat').click();
    await page.waitForFunction(()=>document.querySelector('#chatError').textContent.includes('已停止'));
    await page.locator('#chatConnection').click();
    await page.locator('#aiProvider').selectOption('custom');
    await page.locator('#aiEndpoint').fill('http://unsafe.example/v1');
    await page.locator('#aiModel').fill('test');
    await page.locator('#aiSettingsForm [type=submit]').click();
    assert.match(await page.locator('#aiSettingsError').innerText(),/HTTPS/);
    await page.locator('#aiEndpoint').fill('https://different.example/v1');
    await page.locator('#aiSettingsForm [type=submit]').click();
    assert.match(await page.locator('#aiSettingsError').innerText(),/重新输入 Key/);
    await page.locator('#aiKey').fill('discard-on-cancel');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.querySelector('#aiKey').value==='');
    for(const width of [1440,900,390]){
      await page.setViewportSize({width,height:1000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.ok(await page.locator('#paperChat').evaluate(node=>node.getBoundingClientRect().width<=innerWidth));
    }
    await page.screenshot({path:'test-results/chat-mobile.png'});
    await page.locator('#closePaperChat').click();
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='32');
    assert.equal(await page.locator('#aiSettings').innerText(),'连接我的 AI');
    await page.locator('.paper-chat').first().click();
    assert.equal(await page.locator('.chat-message').count(),0);
    await page.locator('#closePaperChat').click();
    const profiles = [
      {email:'reader-one@example.org',password:'test unlock phrase 1',key:'sealed-key-for-reader-one'},
      {email:'reader-two@example.org',password:'test unlock phrase 2',key:'sealed-key-for-reader-two'}
    ];
    async function saveProfile(profile) {
      await page.locator('#aiSettings').click();
      if (await page.locator('#aiProfile').isVisible()) await page.locator('#aiProfile').selectOption('');
      await page.locator('#aiProvider').selectOption('deepseek');
      await page.locator('#aiDeepSeekModel').selectOption('deepseek-flash');
      await page.locator('#aiKey').fill(profile.key);
      await page.locator('#rememberAi').check();
      await page.locator('#aiEmail').fill(profile.email);
      await page.locator('#aiSavePassword').fill(profile.password);
      await page.locator('#connectAi').click();
      await page.locator('#aiSettingsDialog').waitFor({state:'hidden'});
    }
    for (const profile of profiles) await saveProfile(profile);
    const stored = await page.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage));
    for (const profile of profiles) {
      assert.ok(stored.includes(profile.email));
      assert.ok(!stored.includes(profile.key) && !stored.includes(profile.password));
    }
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='32');
    assert.equal(await page.locator('#aiSettings').innerText(),'连接我的 AI');
    mode='ok';
    for (const profile of profiles) {
      await page.locator('#aiSettings').click();
      await page.locator('#aiProfile').selectOption(profile.email);
      await page.locator('#aiUnlockPassword').fill('incorrect password');
      await page.locator('#unlockAi').click();
      await page.waitForFunction(()=>document.querySelector('#aiSettingsError').textContent.includes('解锁失败'));
      await page.locator('#aiUnlockPassword').fill(profile.password);
      await page.locator('#unlockAi').click();
      await page.locator('#aiSettingsDialog').waitFor({state:'hidden'});
      await page.locator('.paper-chat').first().click();
      assert.equal(await page.locator('.chat-message').count(),0);
      await page.locator('#chatQuestion').fill('使用此账号');
      const count = calls.length;
      await page.locator('#sendChat').click();
      await page.waitForFunction(()=>document.querySelector('#chatQuestion').value==='');
      assert.equal(calls.length,count+1);
      assert.equal(calls.at(-1).headers.authorization,'Bearer '+profile.key);
      assert.equal(calls.at(-1).body.messages.length,3);
      await page.locator('#closePaperChat').click();
    }
    await page.locator('#aiSettings').click();
    await page.locator('#aiProfile').selectOption(profiles[1].email);
    await page.locator('#removeAiProfile').click();
    assert.equal(await page.locator('#aiProfile option').count(),2);
    assert.equal(await page.locator('#aiSettings').innerText(),'连接我的 AI');
    await page.locator('#closeAiSettings').click();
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
    await page.locator('#useLocalAi').click();
    await page.locator('#aiSettingsDialog').waitFor({state:'visible'});
    await page.locator('#closeAiSettings').click();
    await page.getByRole('button',{name:'登录 AI 账号',exact:true}).first().click();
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
    const directCallCount = calls.length;
    await page.locator('#sendChat').click();
    await page.getByText('服务端回答。',{exact:true}).waitFor();
    await page.locator('#chatModel').selectOption('deepseek-v4-pro');
    await page.locator('#chatQuestion').fill('Use the Pro model');
    await page.locator('#sendChat').click();
    await page.waitForFunction(()=>document.querySelectorAll('#chatMessages .assistant').length===2);
    assert.deepEqual(hostedModels,['deepseek-flash','deepseek-v4-pro']);
    assert.equal(calls.length,directCallCount);
    assert.ok(!(await page.evaluate(()=>JSON.stringify(sessionStorage))).includes(password));
    await page.locator('#chatConnection').click();
    await page.locator('#accountSignOut').click();
    assert.ok(await page.locator('#sendChat').isDisabled());
    assert.ok(!(await page.evaluate(()=>JSON.stringify(sessionStorage))).includes(token));
    assert.deepEqual(failures,[]);
    console.log('Passed frontend filters, direct and hosted AI connections, hosted login/reload/logout, key isolation, and responsive layout.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
