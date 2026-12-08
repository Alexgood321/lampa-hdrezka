'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../rezka.js'),'utf8');
const body=src.slice(src.indexOf('    function rezkaUniversalSource(){'),src.indexOf('    function startPlugin() {'));
function harness(opts={}){
 const calls=[];let session='token-fixed-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',pass=0;
 const row={title:'Film',year:'2025',url:'https://rezka.test/films/drama/123-film.html'};
 const doc={querySelector:s=>s==='.b-favorites_content'?{}:null,
 querySelectorAll:s=>s==='.b-content__inline_item'?[{getAttribute:()=>opts.noId?null:'123'}]:s==='a.b-favorites_content__cats_list_link'?[{}]:[]};
 const context={URL,Promise,JSON,Object,Error,setTimeout,clearTimeout,DOMParser:class{parseFromString(){return doc;}},
 isLoggedIn:()=>true,getBridge:()=>'https://bridge.test',getBridgeToken:()=>session,getDomain:()=>'https://rezka.test',
 STORAGE:{login:'login'},Lampa:{Storage:{get:()=>''}},bridgeURL:p=>p,
 bridgeRequest:(path,post,ok)=>{calls.push(path);ok(JSON.stringify({ok:true,authenticated:!opts.unauth,origin:'https://rezka.test'}));},
 rezkaFetchFavorites:(path,done)=>{calls.push(path);if(opts.change&&calls.length===3)session+='x';done(null,path);},
 rezkaParseFavorites:(html,p)=>({cats:[{id:'7',count:opts.badCount?'?':opts.count||'1'}],items:[row],next:!!opts.next,error:''})};
 vm.createContext(context);vm.runInContext(body+'\nthis.adapter=rezkaUniversalSource();',context);return {adapter:context.adapter,calls};
}
test('source adapter is installed by existing HDRezka, no new plugin',()=>assert.match(src,/window\.LampaHDRezkaUniversal=rezkaUniversalSource\(\)/));
test('authenticated double pass returns checked card identities without credentials',async()=>{const h=harness();const r=await h.adapter.scan();assert.equal(r.items[0].sourceId,'123');assert.equal(r.items.length,1);assert.equal(r.complete,true);assert.equal(h.calls.length,8);assert.ok(!JSON.stringify(r).includes('token-fixed'));});
test('rejects unauthorized upstream status',async()=>assert.rejects(harness({unauth:true}).adapter.scan(),/source_not_authenticated/));
test('rejects missing independent numeric ID',async()=>assert.rejects(harness({noId:true}).adapter.scan(),/source_identity_unverified/));
test('rejects wrong expected cardinality',async()=>assert.rejects(harness({count:'2'}).adapter.scan(),/source_count_mismatch/));
test('rejects impossible next page',async()=>assert.rejects(harness({next:true}).adapter.scan(),/source_pagination_invalid/));
test('rejects changed source configuration',async()=>assert.rejects(harness({change:true}).adapter.scan(),/source_scope_changed/));
test('rejects unverified count',async()=>assert.rejects(harness({badCount:true}).adapter.scan(),/source_category_count/));
