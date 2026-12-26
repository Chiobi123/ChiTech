/** Stage 7 business research engine tests (mocked providers, no network). */
const path=require('path');
const { createBusinessResearchEngine, RESEARCH_ERR, validateUrl, stripHtml, validateResearchRequest } = require(path.join(__dirname,'..','chiitech','js','business-research-engine.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}

(async()=>{
  section('Provider registration/validation');
  await safe('register and duplicate/invalid', async()=>{
    const eng=createBusinessResearchEngine();
    const p={id:'mock', capabilities:()=>['search','fetch'], isAvailable:()=>true, search: async()=>({results:[]}), fetch: async()=>({ok:true,source:{url:'https://example.com',title:'x'}})};
    ok('register ok', eng.registerProvider(p).ok===true);
    ok('duplicate rejected', eng.registerProvider(p).ok===false);
    ok('invalid rejected', eng.registerProvider({id:'x'}).ok===false);
    ok('listProviders', eng.listProviders().length===1 && eng.listProviders()[0].id==='mock');
  });

  section('Request/URL validation + SSRF');
  await safe('validates research request', async()=>{
    ok('missing objective/query invalid', validateResearchRequest({}).valid===false);
    ok('valid request normalized', validateResearchRequest({objective:'find suppliers', maxSources:2}).valid===true);
  });
  await safe('ssrf and url validation', async()=>{
    ok('https ok', validateUrl('https://example.com').ok===true);
    ok('http blocked by default', validateUrl('http://example.com').ok===false);
    ok('localhost blocked', validateUrl('https://localhost/test').ok===false);
    ok('127.0.0.1 blocked', validateUrl('https://127.0.0.1/a').ok===false);
    ok('private ip blocked', validateUrl('https://192.168.1.1/a').ok===false);
    ok('metadata-like host blocked', validateUrl('https://169.254.169.254/latest').ok===false);
    ok('credentials blocked', validateUrl('https://user:pass@example.com').ok===false);
  });

  section('Search/fetch normalization, dedupe, evidence/confidence');
  await safe('search normalizes and dedupes', async()=>{
    const eng=createBusinessResearchEngine();
    eng.registerProvider({id:'mock',isAvailable:()=>true,search:async()=>({results:[
      {title:'A',url:'https://example.com/a',snippet:'alpha'},
      {title:'A duplicate',url:'https://example.com/a',snippet:'alpha2'},
      {title:'B',url:'https://example.com/b',snippet:'beta'}
    ]})});
    const r=await eng.search({objective:'test market', maxSources:5});
    ok('search ok', r.ok===true, JSON.stringify(r.error||null));
    ok('deduped to 2', r.sources.length===2, 'len='+r.sources.length);
    ok('source has evidence fields', !!(r.sources[0].sourceId && r.sources[0].url && r.sources[0].retrievedAt));
  });
  await safe('provider unavailable / failure', async()=>{
    const eng=createBusinessResearchEngine();
    const r=await eng.search({objective:'x'});
    ok('no provider returns unavailable', r.ok===false && r.error.code===RESEARCH_ERR.PROVIDER_UNAVAILABLE, JSON.stringify(r.error));
    const eng2=createBusinessResearchEngine();
    eng2.registerProvider({id:'bad',isAvailable:()=>true,search:async()=>{throw new Error('boom');}});
    const r2=await eng2.search({objective:'x'});
    ok('provider failure handled', r2.ok===false, JSON.stringify(r2));
  });
  await safe('fetch uses provider and normalizes; untrusted content stripped', async()=>{
    const eng=createBusinessResearchEngine();
    eng.registerProvider({id:'mock',isAvailable:()=>true,search:async()=>({results:[]}),fetch:async(url)=>({ok:true,source:{url,title:'T',relevantExtractedContent:stripHtml('<html><body><script>alert(1)</script><p>Hello <b>world</b></p></body></html>'),verificationStatus:'fetched'}})});
    const r=await eng.fetchSource('https://example.com/page');
    ok('fetch ok', r.ok===true, JSON.stringify(r.error||null));
    ok('script stripped', r.source.relevantExtractedContent.includes('Hello') && !r.source.relevantExtractedContent.includes('alert(1)'), r.source.relevantExtractedContent);
    ok('evidence register', eng.buildEvidenceRegister([r.source])[0].url==='https://example.com/page');
  });
  await safe('confidence and conflicting info handling', async()=>{
    const eng=createBusinessResearchEngine();
    const sources=[{url:'https://a.com',title:'A',verificationStatus:'fetched',relevantExtractedContent:'x'.repeat(300),reliability:{score:0.7}},{url:'https://b.com',title:'B',verificationStatus:'fetched',relevantExtractedContent:'y'.repeat(300),reliability:{score:0.7}}];
    const c1=eng.assessConfidence(sources,{conflictingClaims:false,missingCritical:false});
    const c2=eng.assessConfidence(sources,{conflictingClaims:true,missingCritical:true});
    ok('higher confidence without conflicts', c1.score > c2.score, JSON.stringify({c1,c2}));
    ok('conflict reason present', c2.reasons.includes('conflicting_claims'));
  });

  section('Safe fetch guards (no real external calls)');
  await safe('safeFetch blocks SSRF and bad protocol', async()=>{
    const eng=createBusinessResearchEngine();
    const r1=await eng.safeFetch('http://127.0.0.1:8080');
    ok('loopback blocked', r1.ok===false, JSON.stringify(r1));
    const r2=await eng.safeFetch('file:///etc/passwd');
    ok('file protocol blocked', r2.ok===false, JSON.stringify(r2));
  });

  // summary
  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 7 BUSINESS RESEARCH ENGINE TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
