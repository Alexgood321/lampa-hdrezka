'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../rezka.js'),'utf8');
const body=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function startPlugin() {'));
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

test('film metadata yields original title, explicit director and duration without guessing IDs',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function rezkaUniversalSource(){'));
 const c={URL};vm.createContext(c);vm.runInContext(body+'\nthis.parse=rezkaUniversalIdentityMetadata;',c);
 const row=(label,val,names=[])=>({querySelectorAll:()=>[{textContent:label},{textContent:val,querySelectorAll:()=>names.map(textContent=>({textContent}))}]});
 const doc={querySelector:()=>({textContent:'Original Film'}),querySelectorAll:s=>s==='.b-post__info tr'?[row('Режиссёр:','Director',['Director']),row('Время:','100 мин.')]:[]};
 const result=c.parse(doc,'https://rezka.test','123');assert.equal(result.identityVerified,true);assert.equal(result.originalTitle,'Original Film');assert.equal(result.runtime,100);assert.deepEqual(Array.from(result.directors),['Director']);assert.equal(result.imdbId,null);
});
test('conflicting explicit IMDb links block fallback rather than choosing an ID',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function rezkaUniversalSource(){'));
 const c={URL};vm.createContext(c);vm.runInContext(body+'\nthis.parse=rezkaUniversalIdentityMetadata;',c);
 const doc={querySelector:()=>null,querySelectorAll:s=>s==='.b-post__info tr'?[]:['https://www.imdb.com/title/tt1234567/','https://imdb.com/title/tt7654321/','https://example.test/title/tt9999999/'].map(url=>({getAttribute:()=>url}))};
 const result=c.parse(doc,'https://rezka.test','123');assert.equal(result.imdbConflict,true);assert.equal(result.imdbId,null);
});

test('continue history parser retains observed episode, watched marker and explicit timestamp without inventing timecode',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalContinueRows('),src.indexOf('    function rezkaUniversalSource(){'));
 const context={URL,Date,rezkaContinueHints:()=>({season:'2',episode:'3',voice:'Studio'})};
 vm.createContext(context);vm.runInContext(body+'\nthis.parse=rezkaUniversalContinueRows;',context);
 const make=(key,dt)=>({getAttribute:()=>key,querySelector:()=>({querySelector:()=>dt?{getAttribute:()=>dt}:null})});
 const items=[{rowIndex:0,url:'https://rezka.test/series/drama/123-title.html',title:'Title',details:'2026, сериал',date:'Сегодня',watched:true},
 {rowIndex:1,url:'https://rezka.test/films/drama/124-title.html',title:'Film',details:'2025',date:'Вчера',watched:false}];
 const rows=[make('videosave_1','2026-12-08T19:00:00+03:00'),make('videosave_2','2026-12-07 10:00')];
 const doc={title:'Досмотреть',querySelector:()=>null,querySelectorAll:()=>rows};
 const result=context.parse(doc,{items,error:'',rowCount:2,skipped:[]},'https://rezka.test');
 assert.equal(result.items[0].season,2);assert.equal(result.items[0].episode,3);
 assert.equal(result.items[0].watchedMarker,true);assert.equal(result.items[0].sourceDateMs,Date.parse('2026-12-08T19:00:00+03:00'));
 assert.equal(result.items[1].sourceDateMs,null);assert.equal(result.items[1].season,null);
 assert.ok(!('position' in result.items[0]));assert.ok(!('completed' in result.items[0]));
 assert.throws(()=>context.parse(doc,{items:items.slice(0,1),rowCount:2,skipped:[]},'https://rezka.test'),/history_parser_partial/);
 rows[1]=make('videosave_1',null);assert.throws(()=>context.parse(doc,{items,rowCount:2,skipped:[]},'https://rezka.test'),/history_row_identity/);
});
test('history adapter is exported without writing history or playback',()=>{const h=harness();assert.equal(typeof h.adapter.history,'function');assert.equal(typeof h.adapter.historyEvidence,'function');});

test('actual history adapter uses authenticated double read, rejects changed rows and never exports HTML or URLs',async()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function startPlugin() {'));
 function fixture(opts={}){
  const calls=[];let reads=0;
  const item={rowIndex:0,url:'https://rezka.test/series/drama/123-title.html',title:'Title',details:'2026, сериал',date:'Сегодня',watched:false,info:''};
  const context={URL,Date,Promise,JSON,Object,Error,setTimeout,clearTimeout,DOMParser:class{parseFromString(){return {title:'Досмотреть',querySelector:()=>null,querySelectorAll:()=>[{getAttribute:()=> 'videosave_1',querySelector:()=>null}]};}},
    isLoggedIn:()=>true,getBridge:()=>'https://bridge.test',getBridgeToken:()=>'private-test-token-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',getDomain:()=>'https://rezka.test',
    STORAGE:{login:'login'},Lampa:{Storage:{get:()=>''}},bridgeURL:p=>p,
    bridgeRequest:(p,post,ok)=>{assert.equal(post,false);calls.push(p);ok(JSON.stringify({ok:true,authenticated:!opts.unauth,origin:'https://rezka.test'}));},
    rezkaFetchFavorites:(p,done)=>{calls.push(p);done(null,String(++reads));},
    rezkaParseContinue:html=>({error:'',rowCount:1,skipped:[],items:[{...item,title:opts.change&&html==='2'?'Changed':item.title}]}),
    rezkaContinueHints:()=>({season:'1',episode:'2',voice:'Studio'})};
  vm.createContext(context);vm.runInContext(body+'\nthis.adapter=rezkaUniversalSource();',context);return {adapter:context.adapter,calls};
 }
 const f=fixture(),r=await f.adapter.history();assert.deepEqual(f.calls,['/v1/status','/continue/','/continue/','/v1/status']);assert.equal(r.fullHistory,false);assert.equal(r.items[0].season,1);assert.equal(r.items[0].sourceDateMs,null);
 assert.ok(!JSON.stringify(r).includes('private-test-token'));assert.ok(!JSON.stringify(r).includes('/series/'));
 await assert.rejects(fixture({change:true}).adapter.history(),/history_snapshot_changed/);
 await assert.rejects(fixture({unauth:true}).adapter.history(),/history_not_authenticated/);
});

test('skipped DOM row does not shift metadata onto the next valid card; all rows accounted for',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalContinueRows('),src.indexOf('    function rezkaUniversalSource(){'));
 const c={URL,Date,rezkaContinueHints:()=>({season:'1',episode:'2',voice:''})};vm.createContext(c);vm.runInContext(body+'\nthis.parse=rezkaUniversalContinueRows;',c);
 const make=(key,dt)=>({getAttribute:()=>key,querySelector:()=>({querySelector:()=>dt?{getAttribute:()=>dt}:null})});
 const rows=[make('videosave_1',null),make('videosave_2','2026-12-08T10:00:00Z'),make('videosave_3','2026-12-08T11:00:00Z')];
 const doc={title:'Досмотреть',querySelector:()=>null,querySelectorAll:()=>rows};
 const items=[{rowIndex:0,url:'https://rezka.test/series/drama/123-title.html',title:'One',details:'2026',date:'Today'},
 {rowIndex:2,url:'https://rezka.test/series/drama/124-title.html',title:'Two',details:'2026',date:'Today'}];
 const r=c.parse(doc,{items,rowCount:3,skipped:[{index:1,reason:'missing_link'}]},'https://rezka.test');
 assert.equal(r.items[1].rowId,'videosave_3');assert.equal(r.items[1].sourceId,'124');assert.equal(r.items[1].sourceDateMs,Date.parse('2026-12-08T11:00:00Z'));assert.equal(r.diagnostics.rawRows,3);assert.equal(r.diagnostics.skippedRows,1);assert.equal(r.diagnostics.reasons.missing_link,1);
 assert.throws(()=>c.parse(doc,{items,rowCount:3,skipped:[]},'https://rezka.test'),/history_parser_partial/);
 assert.throws(()=>c.parse(doc,{items,rowCount:3,skipped:[{index:2,reason:'missing_link'}]},'https://rezka.test'),/history_parser_partial/);
});

test('titleless canonical row is quarantined by HD ID; no title guessed from URL',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalContinueRows('),src.indexOf('    function rezkaUniversalSource(){'));
 const c={URL,Date,rezkaContinueHints:()=>({season:'',episode:'',voice:''})};vm.createContext(c);vm.runInContext(body+'\nthis.parse=rezkaUniversalContinueRows;',c);
 const rows=[{getAttribute:()=> 'videosave_1',querySelector:()=>null},{getAttribute:()=> 'videosave_2',querySelector:q=>q==='.td.title a[href]'?{getAttribute:()=>'/films/drama/999-old.html'}:null}];
 const doc={title:'Досмотреть',querySelector:()=>null,querySelectorAll:()=>rows};
 const r=c.parse(doc,{items:[{rowIndex:0,url:'https://rezka.test/films/drama/123-title.html',title:'Title',details:'2026',date:'Сегодня'}],rowCount:2,skipped:[{index:1,reason:'missing_title'}]},'https://rezka.test');
 assert.equal(r.items.length,1);assert.equal(r.rejected[0].sourceId,'999');assert.equal(r.rejected[0].rowId,'videosave_2');assert.equal(r.diagnostics.skippedRows,1);
 rows[1].querySelector=()=>({getAttribute:()=> 'https://other.test/films/drama/999-old.html'});
 assert.equal(c.parse(doc,{items:[{rowIndex:0,url:'https://rezka.test/films/drama/123-title.html',title:'Title',details:'2026',date:'Сегодня'}],rowCount:2,skipped:[{index:1,reason:'missing_title'}]},'https://rezka.test').rejected[0].sourceId,null);
});

test('universal transport aborts a hung request at the total deadline and ignores late reply',async()=>{
 const code=src.slice(src.indexOf('    function rezkaUniversalRead('),src.indexOf('    function rezkaUniversalSource(){'));
 let now=1000,callback,aborts=0,timer;
 const c={Promise,Error,Date:{now:()=>now},setTimeout:(fn,delay)=>{timer={fn,delay};return 1;},clearTimeout:()=>{}};
 vm.createContext(c);vm.runInContext(code+'\nthis.read=rezkaUniversalRead;',c);
 const promise=c.read(ok=>{callback=ok;return {abort:()=>aborts++};},1500,()=>{},100,'source_read_failed');
 assert.equal(timer.delay,500);now=1500;timer.fn();
 await assert.rejects(promise,/source_deadline/);assert.equal(aborts,1);callback('late');assert.equal(aborts,1);
 await assert.rejects(c.read(()=>{throw Error('should not start');},1500,()=>{},100,'source_read_failed'),/source_deadline/);
});
test('source scan releases busy lock after total deadline',async()=>{
 let now=1000,active,aborts=0,hang=true;
 const h=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function startPlugin() {'));
 const context={URL,Promise,JSON,Object,Error,Date:{now:()=>now},setTimeout:(fn,delay)=>{active={fn,delay};return 1;},clearTimeout:()=>{},isLoggedIn:()=>true,getBridge:()=>'https://bridge.test',getBridgeToken:()=>'test-token-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',getDomain:()=>'https://rezka.test',STORAGE:{login:'login'},Lampa:{Storage:{get:()=>''}},bridgeURL:p=>p,
 bridgeRequest:(p,post,ok)=>{if(!hang)ok(JSON.stringify({ok:true,authenticated:false,origin:'https://rezka.test'}));return {abort:()=>aborts++};}};
 vm.createContext(context);vm.runInContext(h+'\nthis.adapter=rezkaUniversalSource();',context);
 const job=context.adapter.scan();assert.equal(active.delay,22000);now=151000;active.fn();await assert.rejects(job,/source_deadline/);assert.equal(aborts,1);
 hang=false;await assert.rejects(context.adapter.scan(),/source_not_authenticated/);
});

test('verified detail only accepts exact labelled single release year',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function rezkaUniversalSource(){'));
 const c={URL};vm.createContext(c);vm.runInContext(body+'\nthis.parse=rezkaUniversalIdentityMetadata;',c);
 const row=(label,value)=>({querySelectorAll:()=>[{textContent:label},{textContent:value,querySelectorAll:()=>[]}]});
 const doc=rows=>({querySelector:()=>null,querySelectorAll:q=>q==='.b-post__info tr'?rows:[]});
 assert.equal(c.parse(doc([row('Год выпуска:','2021')]),'https://rezka.test','123').year,'2021');
 assert.equal(c.parse(doc([row('Год выпуска:','2021–2024')]),'https://rezka.test','123').year,'');
 assert.equal(c.parse(doc([row('Год выпуска:','2021'),row('Год:','2022')]),'https://rezka.test','123').year,'');
});

test('verified series premiere range is accepted; movies, contradictory and reversed ranges are not',()=>{
 const body=src.slice(src.indexOf('    function rezkaUniversalIdentityMetadata('),src.indexOf('    function rezkaUniversalSource(){'));
 const c={URL};vm.createContext(c);vm.runInContext(body+'\nthis.parse=rezkaUniversalIdentityMetadata;',c);
 const row=(label,value)=>({querySelectorAll:()=>[{textContent:label},{textContent:value,querySelectorAll:()=>[]}]});
 const doc=rows=>({querySelector:()=>null,querySelectorAll:q=>q==='.b-post__info tr'?rows:[]});
 const parse=(v,k)=>c.parse(doc([row('Год выпуска:',v)]),'https://rezka.test','123',k).year;
 assert.equal(parse('2021–2024','tv'),'2021');
 assert.equal(parse('2021 — настоящее время','tv'),'2021');
 assert.equal(parse('2021–','tv'),'2021');
 assert.equal(parse('2024–2021','tv'),'');
 assert.equal(parse('2021–2024','movie'),'');
 assert.equal(parse('2021, 2024','tv'),'');
 assert.equal(c.parse(doc([row('Год выпуска:','2021–2024'),row('Год:','2022')]),'https://rezka.test','123','tv').year,'');
});
