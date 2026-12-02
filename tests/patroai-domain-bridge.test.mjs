import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script, createContext } from "node:vm";

const server = readFileSync(new URL("../server.cjs",import.meta.url),"utf8");
const begin = server.indexOf("function routeInstitutionalHomepage(");
const end = server.indexOf("app.use(routeInstitutionalHomepage);",begin);
assert.ok(begin>0 && end>begin,"Homepage bridge must be a discrete middleware");
assert.ok(server.indexOf("app.use(canonicalWwwRedirect);") < begin,"Legacy apex redirect must run first");
assert.ok(end < server.indexOf('app.get("*"'),"Only homepage bridge, before existing catch-all");

const sandbox=createContext({});
new Script(server.slice(begin,end)).runInContext(sandbox);
const handle=sandbox.routeInstitutionalHomepage;

function request(host,path,method="GET",originalUrl=path){
  const out={redirects:[],nextCalls:0};
  const res={redirect:(status,url)=>{out.redirects.push({status,url});}};
  handle({headers:{host},path,method,originalUrl},res,()=>out.nextCalls++);
  return out;
}

test("only www.patroai.com homepage is routed to the new landing",()=>{
  const r=request("www.patroai.com","/");
  assert.deepEqual(r.redirects,[{status:302,url:"https://patroai.com.br/"}]);
  assert.equal(r.nextCalls,0);
});
test("marketing attribution is preserved, without leaking to arbitrary hosts",()=>{
  const r=request("www.patroai.com","/","GET","/?utm_source=linkedin");
  assert.equal(r.redirects[0].url,"https://patroai.com.br/?utm_source=linkedin");
});
test("existing ORKIO app, public pages, API and service health are preserved",()=>{
  for(const path of ["/app","/app?source=pwa","/blog","/termos","/privacidade","/api","/api/status","/healthz","/env.js","/manifest.webmanifest","/sw.js"]){
    const r=request("www.patroai.com",path,"GET",path);
    assert.equal(r.redirects.length,0,path);
    assert.equal(r.nextCalls,1,path);
  }
});
test("POST, HEAD and alternate hosts obey the boundary",()=>{
  assert.equal(request("www.patroai.com","/","POST").nextCalls,1);
  assert.equal(request("www.patroai.com","/","HEAD").redirects[0].status,302);
  for(const host of ["patroai.com.br","landing-comercial-frontend-production.up.railway.app","web-orkio-frontend-ao67l.up.railway.app","example.com"]){
    const r=request(host,"/");
    assert.equal(r.nextCalls,1,host);
    assert.equal(r.redirects.length,0,host);
  }
});
