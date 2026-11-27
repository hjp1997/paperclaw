// Build with python tests/browser_fixture.py; serve test-results/pages-browser on port 18766.
// Requires Playwright and PAPER_BROWSER pointing to an installed headless Chromium.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PAPER_BROWSER});
  try {
    const context=await browser.newContext(), page=await context.newPage({viewport:{width:1440,height:1000}});
    const failures=[];
    let directCalls=0;
    let arxivRequests=0;
    page.on('pageerror',e=>failures.push(e.message));
    await context.route('https://api.deepseek.com/**', route=>{ directCalls++; return route.abort(); });
    await context.route('https://api.datacite.org/dois?*', route=>{
      arxivRequests++;
      const query=new URL(route.request().url()).searchParams.get('query');
      const title=query.match(/titles\.title:"([^"]+)"/)[1];
      const row=(id, name)=>({id:'10.48550/arXiv.'+id,attributes:{titles:[{title}],creators:[{name}]}});
      const data=[row('2601.00001','Unrelated, Person')];
      if(title==='Paper 0') data.push(row('2601.00002','Example, Alice'));
      return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{data}});
    });
    await page.goto(process.env.PAPER_TEST_URL || 'http://127.0.0.1:18766/paperclaw/');
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='32');
    assert.equal(await page.locator('.paper').count(),20);
    await page.locator('#pageSize').selectOption('10');
    assert.equal(await page.locator('.paper').count(),10);
    await page.locator('#next').click();
    assert.match(await page.locator('#pageInfo').innerText(),/11–20/);
    await page.locator('#pageSize').selectOption('50');
    assert.equal(await page.locator('.paper').count(),32);
    assert.match(await page.locator('#pageInfo').innerText(),/1–32/);
    await page.locator('#pageSize').selectOption('20');
    await page.locator('.favorite-star').first().click();
    assert.ok(await page.locator('#accountSignIn').isDisabled());
    await page.locator('#closeAiAccount').click();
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
    async function openDiscussion(index=0) {
      const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('.paper-chat').nth(index).click()]);
      tab.on('pageerror', error=>failures.push(error.message));
      await tab.locator('#paperChat').waitFor({state:'visible'});
      assert.ok(new URL(tab.url()).pathname.endsWith('/chat.html'));
      assert.equal(await tab.evaluate(()=>window.opener),null);
      return tab;
    }
    const guest = await openDiscussion();
    await guest.getByRole('link',{name:'arXiv ↗',exact:true}).waitFor();
    assert.equal(await guest.locator('#chatArxiv').getAttribute('href'),'https://arxiv.org/abs/2601.00002');
    assert.ok(await guest.locator('#chatMessages').isHidden());
    assert.ok(await guest.locator('#chatQuestion').evaluate(node=>node.clientHeight>=170));
    await guest.locator('[data-question]').first().click();
    assert.ok(await guest.locator('#sendChat').isDisabled());
    await guest.locator('#chatConnection').click();
    assert.ok(await guest.locator('#accountSignIn').isDisabled());
    assert.equal(await guest.locator('#useLocalAi, #aiKey').count(),0);
    await guest.locator('#closeAiAccount').click();
    await guest.locator('#addPrompt').click();
    await guest.locator('#promptLabel').fill('证据和基线');
    await guest.locator('#promptText').fill('请引用原文说明基线设置。');
    await guest.getByRole('button',{name:'保存问题',exact:true}).click();
    await guest.getByRole('button',{name:'证据和基线',exact:true}).click();
    assert.equal(await guest.locator('#chatQuestion').inputValue(),'请引用原文说明基线设置。');
    for(const width of [1440,900,390]){
      await guest.setViewportSize({width,height:1000});
      assert.ok(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await guest.screenshot({path:'test-results/chat-mobile.png'});
    await guest.close();
    const second = await openDiscussion(1);
    await second.getByRole('link',{name:'arXiv ↗',exact:true}).waitFor();
    assert.equal(await second.locator('#chatArxiv').getAttribute('href'),'https://arxiv.org/abs/2601.02353v2');
    assert.equal(arxivRequests,1);
    await second.getByRole('button',{name:'编辑 证据和基线',exact:true}).click();
    await second.locator('#promptText').fill('请列出原文中的实验基线。');
    await second.getByRole('button',{name:'保存问题',exact:true}).click();
    await second.close();
    const third = await openDiscussion(2);
    await third.getByRole('link',{name:'搜索 arXiv ↗',exact:true}).waitFor();
    assert.equal(new URL(await third.locator('#chatArxiv').getAttribute('href')).searchParams.get('query'),await third.locator('#chatTitle').innerText());
    assert.ok(await third.locator('#loadArxiv').isHidden());
    await third.close();
    assert.equal(await page.locator('#visibleCount').innerText(),'32');
    await page.locator('#conferenceChoices input[value="HPCA"]').check();
    await page.locator('#conferenceChoices input[value="INFOCOM"]').uncheck();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='0');
    assert.match(await page.locator('#groups').innerText(),/HPCA 2026/);
    assert.match(await page.locator('#groups').innerText(),/尚未收录/);
    const hostedUrl = 'https://abcdefghijklmnopqrst.supabase.co';
    const password = 'fixture-hosted-user-pw', token = 'fixture.user.token';
    const hostedRequests = [];
    const modelAnswer = [
      '服务端回答。', '', '## 方法', '', '- **推导** $x^2$。', '', '> 原文证据', '',
      '| 指标 | 结果 |', '| --- | --- |', '| 准确率 | 91% |', '',
      '$$', 'x = \\frac{a}{b}', '$$', '',
      '~~~text', 'predict(x)', '~~~', '',
      '[arXiv](https://arxiv.org/abs/2503.11651)', '', '[无效链接](javascript:void(0))',
      '', '<img src="https://example.org/track.png">', '', '![示意图片](https://example.org/figure.png)'
    ].join('\n');
    const published = 'test-results/pages-browser/paperclaw';
    const manifest = JSON.parse(readFileSync(join(published,'manifest.json')));
    const fixtureKeys = edition => JSON.parse(readFileSync(join(published,manifest.groups.find(g=>g.key===edition).file)))
      .map(paper=>edition+'|'+paper.id);
    const conferenceKeys = fixtureKeys('infocom-2025');
    const cloud = new Set(fixtureKeys('icde-2024'));
    await context.route('**/manifest.json', async route => {
      const original = await route.fetch();
      const manifest = await original.json();
      await route.fulfill({response:original, json:{...manifest, auth:{url:hostedUrl, publishable_key:'sb_publishable_fixture'}}});
    });
    await context.route(hostedUrl + '/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'apikey,authorization,content-type,prefer','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS'};
      if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
      if (path === '/auth/v1/token') {
        return route.fulfill(request.postDataJSON().password === password ? {headers, json:{access_token:token,expires_in:3600}} : {status:400, headers});
      }
      assert.equal(request.headers().authorization, 'Bearer ' + token);
      if (path === '/auth/v1/logout') return route.fulfill({status:204, headers});
      if (path === '/rest/v1/paperclaw_favorites') {
        if (request.method() === 'GET') return route.fulfill({headers, json:[...cloud].sort().map(paper_key=>({paper_key}))});
        if (request.method() === 'POST') {
          assert.match(request.headers().prefer, /missing=default/);
          for (const row of request.postDataJSON()) {
            assert.deepEqual(Object.keys(row),['paper_key']);
            cloud.add(row.paper_key);
          }
          return route.fulfill({status:201,headers});
        }
        const key = new URL(request.url()).searchParams.get('paper_key').slice(3);
        assert.equal(request.method(),'DELETE');
        cloud.delete(key);
        return route.fulfill({status:204,headers});
      }
      if (request.method() === 'GET') return route.fulfill({headers, json:{model:'deepseek-flash'}});
      assert.equal(path, '/functions/v1/paperclaw-chat');
      hostedRequests.push(request.postDataJSON());
      return route.fulfill({headers, json:{content:modelAnswer,truncated:false}});
    });
    await page.reload();
    await page.getByRole('button',{name:'登录账号',exact:true}).click();
    assert.equal(await page.locator('#useLocalAi, #aiKey').count(),0);
    await page.locator('#accountEmail').fill('fixture@example.org');
    await page.locator('#accountPassword').fill('wrong');
    await page.locator('#accountSignIn').click();
    await page.locator('#accountError').waitFor({state:'visible'});
    await page.locator('#accountPassword').fill(password);
    await page.locator('#accountSignIn').click();
    await page.locator('#aiAccountDialog').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'账号 · 已登录',exact:true}).waitFor();
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='32');
    assert.deepEqual(failures,[]);
    await page.getByRole('button',{name:'账号 · 已登录',exact:true}).waitFor();
    const star = page.locator('.favorite-star').first();
    const key = await star.getAttribute('data-key');
    await star.click();
    await page.locator('.favorite-star[aria-pressed="true"]').first().waitFor();
    assert.ok(cloud.has(key));
    const legacyKey = conferenceKeys.find(id=>id!==key);
    await page.evaluate(id=>localStorage.setItem('paperclaw:papers:/paperclaw/',JSON.stringify({version:1,papers:[id]})),legacyKey);
    await page.reload();
    await page.locator('.favorite-star[aria-pressed="true"]').first().waitFor();
    assert.equal(await page.locator('#pageSize').inputValue(),'20');
    await page.locator('#savedView').click();
    await page.locator('.favorite-edition').filter({hasText:'ICDE 2024'}).waitFor();
    assert.equal(await page.locator('.favorite-edition').count(),2);
    await page.locator('#importFavorites').click();
    await page.waitForFunction(()=>document.querySelector('#savedView').textContent.includes('3 篇'));
    assert.ok(cloud.has(legacyKey));
    await page.locator('#savedEdition').selectOption('infocom-2025');
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='2');
    await page.evaluate(()=>Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true}));
    const [download] = await Promise.all([page.waitForEvent('download'),page.locator('[data-export="json"]').click()]);
    const exported=JSON.parse(readFileSync(await download.path()));
    assert.equal(exported.length,2);
    assert.ok(exported.every(paper=>paper.conference==='INFOCOM' && paper.year===2025));
    await page.locator('.favorite-star').filter({hasText:'★'}).first().click();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='1');
    assert.equal(cloud.size,2);
    await page.locator('#allView').click();
    await page.waitForFunction(()=>document.querySelector('#visibleCount').textContent==='32');
    const tab = await openDiscussion();
    await tab.getByRole('button',{name:'AI 账号 · 已登录',exact:true}).waitFor();
    assert.equal(await tab.locator('#chatModel').inputValue(),'deepseek-flash');
    await tab.getByRole('button',{name:'证据和基线',exact:true}).click();
    assert.equal(await tab.locator('#chatQuestion').inputValue(),'请列出原文中的实验基线。');
    await tab.getByRole('button',{name:'编辑 证据和基线',exact:true}).click();
    await tab.getByRole('button',{name:'删除问题',exact:true}).click();
    assert.ok(await tab.locator('#customPrompts').isHidden());
    await tab.locator('#chatQuestion').fill('**Use the hosted account**');
    await tab.locator('#sendChat').click();
    await tab.getByText('服务端回答。',{exact:true}).waitFor();
    const answer = tab.locator('.chat-markdown');
    assert.equal(await answer.locator('h2').innerText(),'方法');
    assert.equal(await answer.locator('li strong').innerText(),'推导');
    assert.equal(await answer.locator('blockquote').innerText(),'原文证据');
    assert.equal(await answer.locator('table td').last().innerText(),'91%');
    assert.equal(await answer.locator('math').count(),2);
    assert.match(await answer.locator('pre').innerText(),/predict\(x\)/);
    assert.equal(await answer.locator('a').count(),1);
    assert.equal(await answer.locator('img').count(),0);
    assert.equal(await tab.locator('.chat-message.user p').innerText(),'**Use the hosted account**');
    assert.deepEqual(Object.keys(hostedRequests[0]).sort(), ['abstract','history','model','question','title']);

    const source = await context.newPage();
    await source.setContent('<p>Page one describes the proposed technique.</p><p style="break-before:page">Page two reports measured accuracy of 91 percent.</p>');
    const pdf = await source.pdf({format:'A4'});
    await source.close();
    let arxivAvailable = false;
    await context.route('https://arxiv.org/pdf/2601.00002', route=>route.fulfill({
      status:arxivAvailable ? 200 : 403,
      headers:{'Access-Control-Allow-Origin':'*'},
      contentType:arxivAvailable ? 'application/pdf' : 'text/html',
      body:arxivAvailable ? pdf : 'Unavailable'
    }));
    await tab.locator('#loadArxiv').click();
    await tab.locator('#pdfError').waitFor({state:'visible'});
    assert.equal(await tab.locator('.chat-markdown').count(),1);
    arxivAvailable = true;
    await tab.locator('#loadArxiv').click();
    await tab.getByText('arXiv 全文 · 2601.00002',{exact:true}).waitFor();
    assert.equal(await tab.locator('#arxivSourcePdf').getAttribute('href'),'https://arxiv.org/pdf/2601.00002');
    assert.ok(await tab.locator('#chatMessages').isHidden());
    await tab.locator('#chatModel').selectOption('deepseek-v4-pro');
    await tab.locator('#chatQuestion').fill('What accuracy is reported in arXiv?');
    await tab.locator('#sendChat').click();
    await tab.getByText('服务端回答。',{exact:true}).waitFor();
    assert.match(hostedRequests[1].pdf_pages[1],/91 percent/);
    assert.deepEqual(hostedRequests[1].history,[]);
    await tab.screenshot({path:'test-results/chat-arxiv.png'});
    await tab.locator('#removePdf').click();
    assert.equal(await tab.locator('#chatScope').innerText(),'标题与摘要');
    assert.equal(await tab.locator('.chat-message.user p').innerText(),'**Use the hosted account**');

    await tab.locator('#pdfInput').setInputFiles({
      name:'fixture-paper.pdf', mimeType:'application/pdf', buffer:pdf
    });
    await tab.getByText('全文文字 · fixture-paper.pdf',{exact:true}).waitFor();
    assert.equal(await tab.locator('.chat-message').count(),0);
    await tab.locator('#chatModel').selectOption('deepseek-v4-pro');
    await tab.locator('#chatQuestion').fill('What accuracy does the paper report?');
    await tab.locator('#sendChat').click();
    await tab.getByText('服务端回答。',{exact:true}).waitFor();
    assert.deepEqual(hostedRequests.map(body=>body.model),['deepseek-flash','deepseek-v4-pro','deepseek-v4-pro']);
    const {pdf_pages, history} = hostedRequests[2];
    assert.equal(pdf_pages.length,2);
    assert.match(pdf_pages[0],/proposed technique/);
    assert.match(pdf_pages[1],/91 percent/);
    assert.deepEqual(history,[]);
    await tab.screenshot({path:'test-results/chat-desktop.png'});
    assert.equal(directCalls,0);
    assert.ok(!(await tab.evaluate(()=>JSON.stringify(sessionStorage)+JSON.stringify(localStorage))).includes('91 percent'));
    assert.ok(!(await page.evaluate(()=>JSON.stringify(sessionStorage))).includes(password));
    await tab.locator('#chatConnection').click();
    await tab.locator('#accountSignOut').click();
    assert.ok(await tab.locator('#sendChat').isDisabled());
    assert.ok(await tab.locator('#removePdf').isHidden());
    assert.ok(!(await tab.evaluate(()=>JSON.stringify(sessionStorage))).includes(token));
    await page.getByRole('button',{name:'登录账号',exact:true}).waitFor();
    assert.equal(await page.locator('.favorite-star[aria-pressed="true"]').count(),0);
    assert.deepEqual(failures,[]);
    console.log('Passed library filters, discussion tabs, session reuse, page-ordered PDF extraction, Flash/Pro, and cross-tab sign-out.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
