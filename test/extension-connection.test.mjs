import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../extension-chrome/popup.js", import.meta.url), "utf8");
async function popup({ allowed = true, local = {}, session = {} } = {}) {
  const elements = new Map();
  function element() {
    return { value: "", disabled: true, textContent: "", handlers: {}, classList: { add() {}, remove() {} },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      replaceChildren(...children) { this.children = children; this.value = children[0]?.value || ""; } };
  }
  const calls = { permissions: [], fetch: [], sent: [], local: [], session: [] };
  const store = (data, target) => ({ async get() { return data; }, async set(value) { target.push(value); }, async remove() {} });
  const context = vm.createContext({ URL,
    Option: function(text,value){this.textContent=text;this.value=value;},
    window: { close() {} },
    document: { querySelector(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }, createElement: element },
    chrome: {
      storage: { local: store(local, calls.local), session: store(session, calls.session) },
      permissions: { async request(value) { calls.permissions.push(value); return allowed; }, async contains() { return allowed; } },
      runtime: { async sendMessage(value) {
        calls.sent.push(JSON.parse(JSON.stringify(value)));
        if(value.type==='ACCOUNT_STATUS')return {ok:true,value:{signedIn:false}};
        if(value.type==='ACCOUNT_LOGIN')return {ok:true,value:{signedIn:true,serverUrl:value.payload.serverUrl,profile:{id:'synthetic-owner'},nonce:'synthetic-nonce'}};
        if(value.type==='ACCOUNT_DECKS')return {ok:true,value:[{id:'1',path:'Demo'}]};
        return {ok:true,value:{}};
      } },
    },
    fetch: async()=>{throw Error('Popup must not send credentials to a website directly');},
  });
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  const run = code => vm.runInContext(code, context);
  return { elements, calls, run };
}

test('chosen-host permission precedes background login; capture messages contain no credentials',async()=>{
 const p=await popup();p.elements.get('#serverUrl').value='https://study.example.org:8443/';p.elements.get('#username').value='a@example.test';p.elements.get('#password').value='synthetic-password';
 await p.elements.get('#connectButton').handlers.click();assert.equal(p.calls.permissions[0].origins[0],'https://study.example.org/*');assert.equal(p.elements.get('#password').value,'');
 const login=p.calls.sent.find(m=>m.type==='ACCOUNT_LOGIN');assert.equal(login.payload.serverUrl,'https://study.example.org:8443');assert.equal(login.payload.email,'a@example.test');
 p.elements.get('#word').value='example';await p.elements.get('#captureButton').handlers.click();const capture=p.calls.sent.find(m=>m.type==='START_CAPTURE');assert.deepEqual(capture.payload,{deckId:'1',word:'example',assist:'dictionary'});assert.equal(p.calls.local.length,0);
 p.elements.get('#serverUrl').value='https://another.example.org';p.elements.get('#serverUrl').handlers.input();assert.equal(p.elements.get('#serverUrl').value,'https://study.example.org:8443');
});
test('denied permission sends no password to the background or server',async()=>{
 const p=await popup({allowed:false});p.elements.get('#serverUrl').value='https://study.example.org';await p.elements.get('#connectButton').handlers.click();assert.equal(p.calls.sent.some(m=>m.type==='ACCOUNT_LOGIN'),false);assert.equal(p.elements.get('#deck').disabled,true);
});
test('insecure remote URLs and embedded credentials are rejected before permission requests',async()=>{
 const p=await popup();for(const url of ['http://study.example.org','https://user:password@study.example.org','https://study.example.org/api','https://study.example.org?token=x']){p.elements.get('#serverUrl').value=url;await p.elements.get('#connectButton').handlers.click();}assert.equal(p.calls.permissions.length,0);assert.equal(p.calls.sent.some(m=>m.type==='ACCOUNT_LOGIN'),false);
});
test('opening the popup never reuses a stored Basic password or logs in automatically',async()=>{
 const p=await popup({local:{serverUrl:'http://127.0.0.1:8765',serverUsername:'old'},session:{serverConnection:{password:'old-password'}}});assert.equal(p.elements.get('#password').value,'');assert.equal(p.elements.get('#username').value,'');assert.equal(p.calls.sent.some(m=>m.type==='ACCOUNT_LOGIN'),false);
});
