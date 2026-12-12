const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Response} = require('undici');
require('./runtime.cjs');
const {searchCommons} = require('../src/commons-stickers.ts');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const thumb = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Test.png/250px-Test.png';
function page(changes={}, thumburl=thumb) {
  const fields = { Artist:'<a>Example</a>', License:'cc0', LicenseShortName:'CC0', AttributionRequired:'false',
    LicenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/', ...changes };
  return {pageid:123,title:'File:Test.png',imageinfo:[{mime:'image/png',thumburl,
    extmetadata:Object.fromEntries(Object.entries(fields).map(([k,value])=>[k,{value}]))}]};
}
async function lookup(pages, body=png, status=200, type='image/png', term='猫') {
  const calls=[];
  const result=await searchCommons(term,new AbortController(),async (url,opts)=>{
    calls.push({url,opts});
    if(calls.length===1)return new Response(JSON.stringify({query:{pages}}),{headers:{'content-type':'application/json'}});
    return new Response(body,{status,headers:{'content-type':type}});
  });
  return {calls,result};
}
test('Commons searches remotely with only the submitted term and retains CC0 authorship',async()=>{
  const {calls,result}=await lookup([page({},thumb+'?tracking=ignored')]);
  assert.equal(calls.length,2);
  assert.match(new URL(calls[0].url).searchParams.get('gsrsearch'),/^cat /);
  assert.equal(calls[1].url,thumb);
  assert.deepEqual(result.stickers,[{title:'Test',pageId:123,author:'Example',image:png.toString('base64')}]);
  for(const {opts} of calls){
    assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
    assert.deepEqual(Object.keys(opts.headers),['Accept','User-Agent']);
  }
  assert.equal((await lookup([],png,200,'image/png','https://localhost/')).calls.length,0);
});
test('Commons refuses ambiguous rights, spoofed hosts, non-PNG and URL injection before download',async()=>{
  const pages=[page({License:'cc-by'}),page({AttributionRequired:'true'}),page({Restrictions:'trademark'}),
    page({LicenseUrl:'https://example.org/'}),page({Artist:''}),page({LicenseShortName:'CC BY'}),
    ...['http://127.0.0.1/',thumb.replace('org/','org.evil/'),thumb.replace('https:','http:'),
      thumb.replaceAll('Test.png','Test.svg'),thumb.replaceAll('Test.png','%2fTest.png')].map(url=>page({},url))];
  const {calls,result}=await lookup(pages);
  assert.equal(calls.length,1);assert.deepEqual(result.stickers,[]);
});
test('Commons rejects redirects, oversize, animated, malformed and mislabeled thumbnails',async()=>{
  const huge=Buffer.from(png);huge.writeUInt32BE(65535,16);
  for (const args of [[png,302],[png,200,'image/jpeg'],[Buffer.alloc(262145)],[huge],[png.subarray(0,40)],
    [Buffer.from('<svg/>')],[Buffer.from(png.toString('latin1').replace('IDAT','acTL'),'latin1')]]) {
    assert.deepEqual((await lookup([page()],...args)).result.stickers,[]);
  }
});
