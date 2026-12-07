'use strict';

// Pure read-only planning helpers. A unique search result is never a verified mapping.
function normTitle(x) {
    return typeof x === 'string' ? x.toLowerCase().replace(/ё/g,'е').replace(/[\s.,:;!?«»“”"'()\[\]{}\-_–—]+/g,'').trim() : '';
}
function mediaIdentity(item,domain) {
    if(!item||typeof item.title!=='string'||!item.title.trim()||item.title.length>200)return null;
    try {
        var url=new URL(item.url,domain),root=new URL(domain);
        if(!/^https?:$/.test(url.protocol)||url.origin!==root.origin||url.username||url.password)return null;
        var match=url.pathname.match(/^\/(films|series|tv-series|cartoons|animation|anime|documentary|shows)\/[^?#]+\.html\/?$/i);
        if(!match)return null;
        var kind=match[1].toLowerCase(),year=String(item.year||'');
        return {key:url.pathname.replace(/\/$/,''),title:item.title.trim(),year:/^(19|20)\d{2}$/.test(year)?year:'',
            kind:kind==='films'?'movie':kind==='series'||kind==='tv-series'?'tv':''};
    }catch(ignore){return null;}
}
function parseCubDump(raw) {
    try {
        if(typeof raw==='string'){
            if(raw.length>4000000)return {ok:false,reason:'dump_too_large'};
            raw=JSON.parse(raw);
        }
        if(!raw||!Array.isArray(raw.bookmarks)||raw.bookmarks.length>10000||
            !Number.isSafeInteger(raw.version)||raw.version<0)return {ok:false,reason:'invalid_dump'};
        var entries=[];
        for(var i=0;i<raw.bookmarks.length;i++){
            var row=raw.bookmarks[i];
            if(!row||typeof row.type!=='string'||!(/^[1-9]\d{0,11}$/.test(String(row.card_id))))
                return {ok:false,reason:'invalid_bookmark'};
            var card=row.data;
            if(typeof card==='string'){try{card=JSON.parse(card);}catch(ignore){card=null;}}
            var kind=card&&card.original_name&&!card.original_title?'tv':
                card&&card.original_title&&!card.original_name?'movie':'';
            var valid=card&&String(card.id)===String(row.card_id)&&
                (card.source==='tmdb'||card.source==='cub');
            entries.push({type:row.type,id:String(row.card_id),kind:valid?kind:''});
        }
        return {ok:true,version:raw.version,entries:entries};
    }catch(ignore){return {ok:false,reason:'invalid_dump'};}
}
function inspectCandidate(item,answer,dump,group) {
    if(!item||!item.kind||!item.year||!normTitle(item.title))return {status:'missing_identity'};
    if(!dump||!dump.ok||['book','history'].indexOf(group)<0)return {status:'cub_unverified'};
    if(!answer||!answer[item.kind]||!Array.isArray(answer[item.kind].results))return {status:'search_unavailable'};
    var source=answer[item.kind],candidates=[],seen=Object.create(null),wanted=normTitle(item.title);
    if(Number(source.total_pages)>1)return {status:'search_partial'};
    for(var i=0;i<source.results.length;i++){
        var c=source.results[i];
        if(!c||!(/^[1-9]\d{0,11}$/.test(String(c.id)))||
            (c.source&&c.source!=='tmdb')||(c.media_type&&c.media_type!==item.kind))continue;
        var isTV=item.kind==='tv';
        var year=String(isTV?c.first_air_date||'':c.release_date||'').slice(0,4);
        var names=isTV?[c.name,c.original_name]:[c.title,c.original_title];
        if(year!==item.year||!names.some(function(n){return normTitle(n)===wanted;}))continue;
        var id=String(c.id);
        if(!seen[id]){seen[id]=true;candidates.push({id:id,kind:item.kind});}
    }
    if(!candidates.length)return {status:'no_exact_candidate'};
    if(candidates.length!==1)return {status:'ambiguous'};
    var match=candidates[0],existing=dump.entries.filter(function(e){return e.id===match.id;});
    if(existing.some(function(e){return e.kind!==match.kind;}))return {status:'id_conflict',id:match.id};
    if(existing.some(function(e){return e.type===group;}))return {status:'already_present',id:match.id};
    return {status:'review_required',id:match.id};
}
function sampleItems(rows,domain,limit) {
    var seen=Object.create(null),items=[],invalid=0,duplicates=0,skipped=0;
    (Array.isArray(rows)?rows:[]).forEach(function(row){
        var item=mediaIdentity(row,domain);
        if(!item){invalid++;return;}
        if(seen[item.key]){duplicates++;return;}
        seen[item.key]=true;
        if(items.length>=limit){skipped++;return;}
        items.push(item);
    });
    return {items:items,invalid:invalid,duplicates:duplicates,skipped:skipped};
}
module.exports={mediaIdentity,parseCubDump,inspectCandidate,sampleItems};
