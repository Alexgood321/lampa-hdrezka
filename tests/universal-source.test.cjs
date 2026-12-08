'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../rezka.js'),'utf8');
const body=src.slice(src.indexOf('    function rezkaUniversalSource(){'),src.indexOf('    function startPlugin() {'));
function harness(opts={}){
 const calls=[];let session='token-fixed-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
 const cat=opts.catId||'7';
 const row={title:'Film',year:'2025',url:'https://rezka.test/films/drama/123-film.html'};
 const row2={title:'Film2',year:'2025',url:'https://rezka.test/series/drama/124-film.html'};
 const counts=opts.count===undefined?'1':opts.count;
 function fixture(html){
   const root=html==='/favorites/',p2=/page\/2\//.test(html),paged=!!opts.paged&&!root;
   const next=!!opts.next||(paged&&!p2);
   const rows=opts.empty&&!root?[]:paged&&p2?[row2]:[row];
   const category=opts.noCats?[]:[{id:cat,count:counts},...(opts.duplicate?[{id:cat,count:opts.conflict?'2':counts}]:[])];
   const nodes=rows.map(r=>({getAttribute:()=>opts.noId?null:opts.badId?'999':r===row?'123':'124'}));
   const links=next&&(!root||opts.next)?[{getAttribute:()=>'/favorites/'+(root?'':cat+'/')+'page/'+(opts.gap?'3':'2')+'/'}]:[];
   return {rows,category,nodes,links,next:next&&(!opts.gap),root};
 }
 const doc=html=>{const f=fixture(html);return {title:opts.loginTitle?'Login':'',
 querySelector:s=>s==='.b-favorites_content'&&!opts.noWrapper?{}:s==='#challenge-form, .cf-challenge'&&opts.challenge?{}:null,
 querySelectorAll:s=>s==='.b-content__inline_item'?f.nodes:s==='a.b-favorites_content__cats_list_link'?f.category.map(()=>({})):s.includes('.b-navigation')?f.links:[]};};
 const context={URL,Promise,JSON,Object,Error,setTimeout,clearTimeout,DOMParser:class{parseFromString(html){return doc(html);}},
 isLoggedIn:()=>true,getBridge:()=>'https://bridge.test',getBridgeToken:()=>session,getDomain:()=>'https://rezka.test',
 STORAGE:{login:'login'},Lampa:{Storage:{get:()=>''}},bridgeURL:p=>p,
 rezkaSiteURL:p=>new URL(p,'https://rezka.test').href,
 bridgeRequest:(path,post,ok)=>{calls.push(path);ok(JSON.stringify({ok:true,authenticated:!opts.unauth,origin:'https://rezka.test'}));},
 rezkaFetchFavorites:(path,done)=>{calls.push(path);if(opts.change&&calls.length===3)session+='x';done(null,path);},
 rezkaParseFavorites:(html,p)=>{const f=fixture(html);return {cats:f.category,items:opts.partial?[]:f.rows,next:f.next,error:opts.parserError?'rejected':''};}};
 vm.createContext(context);vm.runInContext(body+'\nthis.adapter=rezkaUniversalSource();',context);return {adapter:context.adapter,calls};
}
test('source adapter is installed by existing HDRezka, no new plugin',()=>assert.match(src,/window\.LampaHDRezkaUniversal=rezkaUniversalSource\(\)/));
test('authenticated double pass includes root, categories and no credentials',async()=>{const h=harness();const r=await h.adapter.scan();assert.equal(r.items[0].sourceId,'123');assert.equal(r.items.length,1);assert.equal(r.complete,true);assert.equal(h.calls.length,8);assert.ok(!JSON.stringify(r).includes('token-fixed'));});
test('rejects unauthorized upstream status',async()=>assert.rejects(harness({unauth:true}).adapter.scan(),/source_not_authenticated/));
test('missing DOM ID permits read-only canonical path observation',async()=>{const h=harness({noId:true});const r=await h.adapter.scan();assert.equal(r.evidence.mode,'observation');assert.equal(r.evidence.pathOnly,4);});
test('conflicting DOM ID rejected',async()=>assert.rejects(harness({badId:true}).adapter.scan(),/source_identity_conflict/));
test('rejects wrong expected cardinality',async()=>assert.rejects(harness({count:'2'}).adapter.scan(),/source_count_mismatch/));
test('rejects impossible next page',async()=>assert.rejects(harness({next:true}).adapter.scan(),/source_duplicate|source_pagination_invalid/));
test('rejects changed source configuration',async()=>assert.rejects(harness({change:true}).adapter.scan(),/source_scope_changed/));
for(const count of ['', '?', 'нет счётчика'])test('optional count '+JSON.stringify(count),async()=>{const r=await harness({count}).adapter.scan();assert.equal(r.evidence.unknownCounts,1);assert.equal(r.evidence.mode,'observation');});
test('parenthesized count supported',async()=>{const r=await harness({count:'(1)'}).adapter.scan();assert.equal(r.evidence.unknownCounts,0);});
test('category zero and duplicate identical navigation accepted',async()=>{const r=await harness({catId:'0',duplicate:true}).adapter.scan();assert.equal(r.evidence.collections,1);});
test('conflicting duplicate category totals rejected',async()=>assert.rejects(harness({duplicate:true,conflict:true}).adapter.scan(),/source_category_conflict/));
test('mirror without optional wrapper but exact category markers is supported',async()=>{const r=await harness({noWrapper:true}).adapter.scan();assert.equal(r.complete,true);});
test('generic card grid without collection evidence is rejected',async()=>assert.rejects(harness({noWrapper:true,noCats:true}).adapter.scan(),/source_index_structure/));
test('challenge and login remain blocked with specific status',async()=>{await assert.rejects(harness({challenge:true}).adapter.scan(),/source_index_challenge/);await assert.rejects(harness({loginTitle:true}).adapter.scan(),/source_index_login/);});
test('parser rejects and skipped rows remain blocked',async()=>{await assert.rejects(harness({parserError:true}).adapter.scan(),/source_index_parser_rejected/);await assert.rejects(harness({partial:true}).adapter.scan(),/source_index_parser_partial/);});
test('unknown count with valid pagination traverses all visible pages',async()=>{const h=harness({count:'',paged:true});const r=await h.adapter.scan();assert.deepEqual(Array.from(r.items,x=>x.sourceId),['123','124']);assert.equal(r.evidence.pages,6);});
test('known count validates second page too',async()=>{const r=await harness({count:'2',paged:true}).adapter.scan();assert.equal(r.items.length,2);});
test('visible pagination gap is rejected',async()=>assert.rejects(harness({count:'',paged:true,gap:true}).adapter.scan(),/source_pagination_gap/));
test('empty category without explicit zero is rejected',async()=>assert.rejects(harness({count:'',empty:true}).adapter.scan(),/source_empty_unverified/));
test('diagnostic counters are available after a failure, never account secrets',async()=>{const h=harness({count:'2'});await assert.rejects(h.adapter.scan());const r=h.adapter.report();assert.equal(r.phase,'collection');assert.ok(r.requests>0);assert.ok(!JSON.stringify(r).includes('token-fixed'));});

test('unchanged automatic scan uses one complete pass, manual still uses two',async()=>{const h=harness();const a=await h.adapter.scan();const b=await h.adapter.scan({forceFull:false});const c=await h.adapter.scan({forceFull:true});assert.equal(a.evidence.passes,2);assert.equal(b.evidence.passes,1);assert.equal(b.requests,5);assert.equal(c.evidence.passes,2);});
test('unobserved ID cannot resolve external evidence',async()=>{const h=harness();await h.adapter.scan();await assert.rejects(h.adapter.evidence('999'),/source_member_unverified/);});
